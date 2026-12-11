import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "../src/server";
import { PairingStore } from "../src/companion";
import { tempDir } from "./helpers";

const HOSTED = "https://editor.example";
const EVIL = "https://evil.example";

/** Raw HTTP so tests can set Host / Origin / Sec-Fetch-Site freely (fetch forbids some of these). */
function call(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: unknown) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; json: () => any; text: string }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest(
      { host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...(data ? { "content-type": "application/json" } : {}), ...headers } },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, text, json: () => JSON.parse(text) }));
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

describe("local companion: hosted page ↔ localhost security", () => {
  let server: Server;
  let port: number;
  let pairingsFile: string;
  const codes: Array<{ origin: string; code: string }> = [];

  beforeAll(async () => {
    const dir = tempDir();
    pairingsFile = join(dir, "pairings.json");
    const { app } = createServer({
      dataDir: join(dir, "data"),
      rateLimit: 1000,
      companion: { allowedOrigins: [HOSTED], pairingsFile, onCode: (origin, code) => codes.push({ origin, code }) },
    });
    await new Promise<void>((r) => (server = app.listen(0, "127.0.0.1", () => r())));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => server?.close());

  it("rejects non-loopback Host headers (DNS rebinding)", async () => {
    expect((await call(port, "GET", "/api/projects", { host: "evil.example" })).status).toBe(403);
    expect((await call(port, "GET", "/api/projects", { host: `localhost:${port}` })).status).toBe(200);
  });

  it("serves same-origin and non-browser clients without pairing", async () => {
    expect((await call(port, "GET", "/api/projects")).status).toBe(200);
    expect((await call(port, "GET", "/api/projects", { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin" })).status).toBe(200);
  });

  it("answers CORS preflight only for allowed origins, including Private Network Access", async () => {
    const ok = await call(port, "OPTIONS", "/api/projects", {
      origin: HOSTED,
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization",
      "access-control-request-private-network": "true",
    });
    expect(ok.status).toBe(204);
    expect(ok.headers["access-control-allow-origin"]).toBe(HOSTED);
    expect(ok.headers["access-control-allow-private-network"]).toBe("true");
    const bad = await call(port, "OPTIONS", "/api/projects", { origin: EVIL, "access-control-request-method": "GET" });
    expect(bad.status).toBe(403);
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("blocks cross-site requests that are not paired, even simple ones", async () => {
    const r = await call(port, "GET", "/api/projects", { origin: HOSTED, "sec-fetch-site": "cross-site" });
    expect(r.status).toBe(401);
    expect(r.json().pairing).toBe(true);
    // a <video src> / form post from another site has no Origin but does carry Sec-Fetch-Site
    expect((await call(port, "GET", "/api/projects", { "sec-fetch-site": "cross-site" })).status).toBe(401);
    expect((await call(port, "POST", "/api/jobs/x/cancel", { origin: EVIL })).status).toBe(401);
  });

  it("hello reports the companion and whether the origin may pair", async () => {
    const h = (await call(port, "GET", "/api/companion/hello", { origin: HOSTED })).json();
    expect(h).toMatchObject({ app: "captioner", paired: false, originAllowed: true });
    expect((await call(port, "GET", "/api/companion/hello", { origin: EVIL })).json().originAllowed).toBe(false);
  });

  it("refuses to start pairing for origins that are not allowed", async () => {
    expect((await call(port, "POST", "/api/companion/pair/request", { origin: EVIL })).status).toBe(403);
    expect(codes.some((c) => c.origin === EVIL)).toBe(false);
  });

  it("pairs with the code from the terminal and issues an origin-bound token", async () => {
    expect((await call(port, "POST", "/api/companion/pair/request", { origin: HOSTED })).status).toBe(200);
    const code = codes.find((c) => c.origin === HOSTED)!.code;
    expect(code).toMatch(/^\d{6}$/);
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await call(port, "POST", "/api/companion/pair/confirm", { origin: HOSTED }, { code: wrong })).status).toBe(400);
    // the code cannot be confirmed from a different origin
    expect((await call(port, "POST", "/api/companion/pair/confirm", { origin: EVIL }, { code })).status).toBe(403);
    const ok = await call(port, "POST", "/api/companion/pair/confirm", { origin: HOSTED }, { code });
    expect(ok.status).toBe(200);
    const token = ok.json().token as string;
    expect(token.length).toBeGreaterThan(30);

    const auth = { authorization: `Bearer ${token}`, "sec-fetch-site": "cross-site" };
    expect((await call(port, "GET", "/api/projects", { origin: HOSTED, ...auth })).status).toBe(200);
    // token stolen by another site is useless: it is bound to the origin it was issued to
    expect((await call(port, "GET", "/api/projects", { origin: EVIL, ...auth })).status).toBe(401);
    // media/download URLs carry the token in the query and no Origin
    expect((await call(port, "GET", `/api/projects?token=${token}`, { "sec-fetch-site": "cross-site" })).status).toBe(200);
    expect((await call(port, "GET", "/api/companion/hello", { origin: HOSTED, authorization: `Bearer ${token}` })).json().paired).toBe(true);

    // the code is single-use
    expect((await call(port, "POST", "/api/companion/pair/confirm", { origin: HOSTED }, { code })).status).toBe(400);
    // persisted, without leaking through list()
    expect(existsSync(pairingsFile)).toBe(true);
    expect(readFileSync(pairingsFile, "utf8")).toContain(HOSTED);
  });

  it("voids a pairing request after too many wrong codes", () => {
    const s = new PairingStore(join(tempDir(), "p.json"));
    const code = s.request(HOSTED);
    const wrong = code === "123456" ? "654321" : "123456";
    for (let i = 0; i < 4; i++) expect(s.confirm(HOSTED, wrong).error).toBe("Wrong code.");
    expect(s.confirm(HOSTED, wrong).error).toMatch(/Too many/);
    expect(s.confirm(HOSTED, code).token).toBeUndefined();
  });

  it("revokes pairings", () => {
    const s = new PairingStore(join(tempDir(), "p.json"));
    const code = s.request(HOSTED);
    const { token } = s.confirm(HOSTED, code);
    expect(s.check(token, HOSTED)).not.toBeNull();
    expect(s.list()[0]).not.toHaveProperty("token");
    expect(s.revoke(HOSTED)).toBe(1);
    expect(s.check(token, HOSTED)).toBeNull();
  });
});
