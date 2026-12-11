import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { NextFunction, Request, Response, Router } from "express";
import express from "express";

/**
 * Local companion security.
 *
 * The editor can be a static page hosted anywhere (e.g. https://captioner.example) while all heavy work runs on the
 * user's own machine through `captioner serve` on 127.0.0.1. Any website can try to reach localhost, so:
 *
 *  1. Host check — only loopback Host headers are served (defeats DNS-rebinding attacks).
 *  2. Origin allowlist + CORS — only configured hosted origins get CORS headers (others cannot read responses),
 *     including Chrome's Private/Local Network Access preflight header.
 *  3. Pairing — a cross-origin page must pair once: the companion shows a 6-digit code in its own terminal, the user
 *     types it into the page, and the page receives a token bound to its origin. A malicious page cannot see the code.
 *  4. Every cross-site request (Origin or Sec-Fetch-Site says so) needs a valid token for that origin.
 *     Same-origin requests (the editor served by the companion itself) and non-browser clients (CLI, curl) are local.
 */

export interface Pairing {
  token: string;
  origin: string;
  createdAt: string;
  lastUsedAt?: string;
}

interface Pending {
  origin: string;
  code: string;
  expires: number;
  attempts: number;
}

export const DEFAULT_PAIRINGS_FILE = join(homedir(), ".captioner", "pairings.json");
const CODE_TTL_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

export class PairingStore {
  private pairings: Pairing[] = [];
  private pending = new Map<string, Pending>();

  constructor(private file = process.env.CAPTIONER_PAIRINGS_FILE ?? DEFAULT_PAIRINGS_FILE) {
    if (existsSync(file)) {
      try {
        this.pairings = (JSON.parse(readFileSync(file, "utf8")) as { pairings?: Pairing[] }).pairings ?? [];
      } catch {
        this.pairings = [];
      }
    }
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ pairings: this.pairings }, null, 2), { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, this.file);
  }

  list(): Array<Omit<Pairing, "token">> {
    return this.pairings.map(({ token: _t, ...p }) => p);
  }

  /** Start pairing for an origin; returns the code to show in the companion's terminal. */
  request(origin: string): string {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    this.pending.set(origin, { origin, code, expires: Date.now() + CODE_TTL_MS, attempts: 0 });
    return code;
  }

  /** Exchange a code for a token. Wrong codes count; after MAX_ATTEMPTS the request is void. */
  confirm(origin: string, code: string): { token?: string; error?: string } {
    const p = this.pending.get(origin);
    if (!p || p.expires < Date.now()) {
      this.pending.delete(origin);
      return { error: "No pairing in progress or the code expired. Start again." };
    }
    p.attempts++;
    const ok = code.length === p.code.length && timingSafeEqual(Buffer.from(code), Buffer.from(p.code));
    if (!ok) {
      if (p.attempts >= MAX_ATTEMPTS) {
        this.pending.delete(origin);
        return { error: "Too many wrong codes. Start pairing again." };
      }
      return { error: "Wrong code." };
    }
    this.pending.delete(origin);
    const token = randomBytes(32).toString("base64url");
    this.pairings.push({ token, origin, createdAt: new Date().toISOString() });
    this.save();
    return { token };
  }

  /** Validate a token; it is only valid for the origin it was issued to (when the request carries an Origin). */
  check(token: string | undefined, origin: string | undefined): Pairing | null {
    if (!token) return null;
    const p = this.pairings.find((x) => x.token.length === token.length && timingSafeEqual(Buffer.from(x.token), Buffer.from(token)));
    if (!p) return null;
    if (origin && origin !== p.origin) return null;
    p.lastUsedAt = new Date().toISOString();
    return p;
  }

  revoke(originOrAll: string): number {
    const before = this.pairings.length;
    this.pairings = originOrAll === "all" ? [] : this.pairings.filter((p) => p.origin !== originOrAll);
    this.save();
    return before - this.pairings.length;
  }
}

export interface CompanionOptions {
  /** hosted editor origins allowed to pair, e.g. "https://captioner.example" */
  allowedOrigins: string[];
  /** extra Host header values to accept (e.g. a LAN IP), besides loopback */
  allowedHosts?: string[];
  store: PairingStore;
  /** called with the pairing code; the CLI prints it prominently */
  onCode?: (origin: string, code: string) => void;
  version?: string;
}

export function parseOrigins(s: string | undefined): string[] {
  return (s ?? "")
    .split(",")
    .map((x) => x.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

/** Dev origins that are always allowed to pair (the Vite dev server). */
export const DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

function bearer(req: Request): string | undefined {
  const h = req.headers.authorization;
  if (h?.startsWith("Bearer ")) return h.slice(7);
  // <video src> and download links cannot send headers
  return req.method === "GET" ? (req.query.token as string | undefined) : undefined;
}

export interface CompanionGuard {
  /** must run before everything else */
  hostAndCors: (req: Request, res: Response, next: NextFunction) => void;
  /** resolves req.user for local/companion mode, or rejects */
  auth: (req: Request, res: Response, next: NextFunction) => void;
  routes: Router;
}

export function companion(opts: CompanionOptions): CompanionGuard {
  const allowed = new Set([...opts.allowedOrigins, ...DEV_ORIGINS]);
  const extraHosts = new Set((opts.allowedHosts ?? []).map((h) => h.toLowerCase()));
  const selfOrigin = (req: Request) => `http://${req.headers.host}`;

  const hostAndCors = (req: Request, res: Response, next: NextFunction) => {
    const host = String(req.headers.host ?? "");
    if (!LOOPBACK_HOST.test(host) && !extraHosts.has(host.toLowerCase())) {
      res.status(403).json({ error: "Forbidden host" });
      return;
    }
    const origin = req.headers.origin;
    if (origin && origin !== selfOrigin(req) && allowed.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Expose-Headers", "Content-Disposition, Content-Length, Content-Range, Accept-Ranges");
      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Range");
        res.setHeader("Access-Control-Max-Age", "600");
        // Chrome Private/Local Network Access: a public site reaching localhost must be explicitly allowed
        if (req.headers["access-control-request-private-network"]) res.setHeader("Access-Control-Allow-Private-Network", "true");
        res.status(204).end();
        return;
      }
    } else if (req.method === "OPTIONS" && origin && origin !== selfOrigin(req)) {
      res.status(403).json({ error: "Origin not allowed" });
      return;
    }
    next();
  };

  const auth = (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const sfs = req.headers["sec-fetch-site"];
    const crossSite = (!!origin && origin !== selfOrigin(req)) || (typeof sfs === "string" && sfs !== "same-origin" && sfs !== "none");
    if (!crossSite) {
      req.user = "local";
      return next();
    }
    const p = opts.store.check(bearer(req), origin);
    if (!p) {
      res.status(401).json({ error: "Not paired with this companion", pairing: true });
      return;
    }
    req.user = "local";
    next();
  };

  const routes = express.Router();
  // public: lets a hosted page detect the companion and whether it is already paired
  routes.get("/hello", (req, res) => {
    const origin = req.headers.origin;
    const paired = !!opts.store.check(bearer(req), origin);
    res.json({ app: "captioner", version: opts.version ?? "dev", paired, originAllowed: !origin || origin === selfOrigin(req) || allowed.has(origin) });
  });
  routes.post("/pair/request", (req, res) => {
    const origin = req.headers.origin;
    if (!origin || !allowed.has(origin)) {
      res.status(403).json({ error: "This website is not allowed to pair. Add it with --allow-origin." });
      return;
    }
    const code = opts.store.request(origin);
    (opts.onCode ?? defaultShowCode)(origin, code);
    res.json({ ok: true, expiresInSec: CODE_TTL_MS / 1000 });
  });
  routes.post("/pair/confirm", express.json(), (req, res) => {
    const origin = req.headers.origin;
    if (!origin || !allowed.has(origin)) {
      res.status(403).json({ error: "Origin not allowed" });
      return;
    }
    const code = String((req.body as { code?: string } | undefined)?.code ?? "").replace(/\D/g, "");
    const r = opts.store.confirm(origin, code);
    if (!r.token) {
      res.status(400).json({ error: r.error });
      return;
    }
    res.json({ token: r.token });
  });
  return { hostAndCors, auth, routes };
}

function defaultShowCode(origin: string, code: string) {
  const rows = [`Pairing request from ${origin}`, `Enter this code in the browser:  ${code.split("").join(" ")}`, "Expires in 5 minutes. Ignore it if this wasn't you."];
  const w = Math.max(...rows.map((r) => r.length)) + 4;
  const line = "─".repeat(w);
  console.log(`\n┌${line}┐\n${rows.map((r) => `│  ${r.padEnd(w - 2)}│`).join("\n")}\n└${line}┘\n`);
}
