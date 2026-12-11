import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { existsSync, renameSync, rmSync } from "node:fs";
import { extname, join, resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { PRESETS, applyAutoEmojis, applyPreset, createProject, getPreset, newId, type AspectRatio, type CaptionProject, type MediaInfo } from "@captioner/core";
import { JobManager, type Job } from "./jobs";
import { ProjectStore, type ProjectMeta } from "./store";
import { makeProxy, probe } from "./media";
import { transcribe, type ProviderName } from "./transcribe";
import { exportSubtitles, exportVideo, type Resolution } from "./export";
import { PairingStore, companion, parseOrigins } from "./companion";

export interface ServerConfig {
  dataDir?: string;
  /** "alice:token1,bob:token2". Unset = single local user without auth (bind to localhost only). */
  users?: string;
  maxUploadMb?: number;
  /** mutating requests per user per minute */
  rateLimit?: number;
  webDist?: string;
  concurrency?: number;
  /** local companion mode (no `users`): which hosted editor origins may pair, and where pairings are stored */
  companion?: {
    allowedOrigins?: string[];
    allowedHosts?: string[];
    pairingsFile?: string;
    onCode?: (origin: string, code: string) => void;
  };
  version?: string;
}

const MEDIA_EXT = new Set([".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus", ".flac"]);

declare module "express-serve-static-core" {
  interface Request {
    user: string;
  }
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function aspectFor(m: MediaInfo): AspectRatio {
  if (!m.hasVideo || !m.width || !m.height) return "9:16";
  const r = m.width / m.height;
  if (r < 0.7) return "9:16";
  if (r > 1.4) return "16:9";
  if (r > 0.95 && r < 1.05) return "1:1";
  if (r >= 0.75 && r <= 0.85) return "4:5";
  return "original";
}

export function createServer(cfg: ServerConfig = {}) {
  const store = new ProjectStore(cfg.dataDir);
  const jobs = new JobManager(cfg.concurrency ?? 1);
  const tokens = new Map<string, string>();
  for (const pair of (cfg.users ?? process.env.CAPTIONER_USERS ?? "").split(",").filter(Boolean)) {
    const [user, token] = pair.split(":");
    if (user && token) tokens.set(token, user);
  }
  const authEnabled = tokens.size > 0;
  const maxUpload = (cfg.maxUploadMb ?? Number(process.env.CAPTIONER_MAX_UPLOAD_MB ?? 4096)) * 1024 * 1024;
  const limit = cfg.rateLimit ?? 120;
  const hits = new Map<string, number[]>();

  const app = express();
  app.disable("x-powered-by");

  // ---- local companion: host check, CORS for hosted editor origins, pairing (see companion.ts)
  const pairings = new PairingStore(cfg.companion?.pairingsFile);
  const guard = authEnabled
    ? null
    : companion({
        allowedOrigins: cfg.companion?.allowedOrigins ?? parseOrigins(process.env.CAPTIONER_ALLOWED_ORIGINS),
        allowedHosts: cfg.companion?.allowedHosts ?? parseOrigins(process.env.CAPTIONER_ALLOWED_HOSTS),
        store: pairings,
        onCode: cfg.companion?.onCode,
        version: cfg.version,
      });
  if (guard) {
    app.use(guard.hostAndCors);
    app.use("/api/companion", guard.routes);
  }
  app.use(express.json({ limit: "20mb" }));

  // ---- auth: Bearer header, or ?token= for <video>/download URLs that cannot send headers
  app.use("/api", (req, res, next) => {
    if (req.path === "/health") return next();
    if (guard) return guard.auth(req, res, next);
    const h = req.headers.authorization;
    const tok = h?.startsWith("Bearer ") ? h.slice(7) : req.method === "GET" ? (req.query.token as string | undefined) : undefined;
    const user = tok ? tokens.get(tok) : undefined;
    if (!user) return next(new HttpError(401, "Unauthorized"));
    req.user = user;
    next();
  });

  // ---- simple sliding-window rate limit on mutations
  app.use("/api", (req, _res, next) => {
    if (req.method === "GET") return next();
    const now = Date.now();
    const arr = (hits.get(req.user) ?? []).filter((t) => now - t < 60_000);
    if (arr.length >= limit) return next(new HttpError(429, "Too many requests, slow down"));
    arr.push(now);
    hits.set(req.user, arr);
    next();
  });

  const owned = (req: Request): ProjectMeta => {
    const meta = store.getMeta(String(req.params.id));
    if (!meta) throw new HttpError(404, "Project not found");
    if (meta.owner !== req.user) throw new HttpError(404, "Project not found"); // do not leak existence
    return meta;
  };
  const ownedJob = (req: Request): Job => {
    const j = jobs.get(String(req.params.id));
    if (!j || j.owner !== req.user) throw new HttpError(404, "Job not found");
    return j;
  };
  const wrap = (fn: (req: Request, res: Response) => unknown) => (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .catch(next);
  };

  app.get("/api/health", (_req, res) => res.json({ ok: true, auth: authEnabled }));
  app.get("/api/presets", (_req, res) => res.json(PRESETS));
  app.get("/api/projects", (req, res) => res.json(store.list(req.user)));

  const upload = multer({
    storage: multer.diskStorage({
      destination: store.tmpDir,
      filename: (_req, file, cb) => cb(null, `${Date.now()}-${newId("u")}${extname(file.originalname).toLowerCase()}`),
    }),
    limits: { fileSize: maxUpload, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (MEDIA_EXT.has(extname(file.originalname).toLowerCase())) cb(null, true);
      else cb(new HttpError(415, `Unsupported file type. Allowed: ${[...MEDIA_EXT].join(" ")}`));
    },
  });

  app.post(
    "/api/projects",
    upload.single("file"),
    wrap(async (req, res) => {
      const f = req.file;
      if (!f) throw new HttpError(400, "Missing file field");
      let media: MediaInfo;
      try {
        media = await probe(f.path);
      } catch (e) {
        rmSync(f.path, { force: true });
        throw new HttpError(422, (e as Error).message);
      }
      if (media.duration > Number(process.env.CAPTIONER_MAX_DURATION_SEC ?? 3 * 3600)) {
        rmSync(f.path, { force: true });
        throw new HttpError(422, "Media is longer than the allowed maximum");
      }
      const id = newId("p");
      const now = new Date().toISOString();
      const sourceFile = `source${extname(f.originalname).toLowerCase()}`;
      const meta: ProjectMeta = {
        id,
        owner: req.user,
        name: String(req.body?.name || basename(f.originalname, extname(f.originalname))).slice(0, 120),
        sourceFile,
        media,
        createdAt: now,
        updatedAt: now,
      };
      store.createMeta(meta);
      renameSync(f.path, join(store.dir(id), sourceFile));
      // preview proxy for large or non-browser-friendly video
      const needsProxy = media.hasVideo && (Math.max(media.width, media.height) > 1280 || !/^(h264|vp8|vp9|av1)$/.test(media.codec ?? "") || !/\.(mp4|webm|m4v|mov)$/.test(sourceFile));
      let proxyJob: Job | undefined;
      if (needsProxy) {
        proxyJob = jobs.submit({ type: "proxy", owner: req.user, projectId: id, params: {} }, async (ctx) => {
          await makeProxy(join(store.dir(id), sourceFile), join(store.dir(id), "proxy.mp4"), media, {
            signal: ctx.signal,
            onProgress: (p) => ctx.progress(p, "Building preview proxy"),
          });
          store.updateMeta(id, { proxyFile: "proxy.mp4" });
          return { proxy: "proxy.mp4" };
        });
      }
      res.status(201).json({ meta, proxyJob });
    }),
  );

  app.get("/api/projects/:id", wrap((req, res) => {
    const meta = owned(req);
    res.json({ meta, project: store.getProject(meta.id) });
  }));

  app.put("/api/projects/:id/doc", wrap((req, res) => {
    const meta = owned(req);
    const p = req.body as CaptionProject;
    if (p?.id !== meta.id) throw new HttpError(400, "Project id mismatch");
    try {
      store.saveProject(meta.id, { ...p, updatedAt: new Date().toISOString() });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    res.json({ ok: true });
  }));

  app.delete("/api/projects/:id", wrap((req, res) => {
    const meta = owned(req);
    for (const j of jobs.list((x) => x.projectId === meta.id)) jobs.cancel(j.id);
    store.delete(meta.id);
    res.json({ ok: true });
  }));

  app.get("/api/projects/:id/media", wrap((req, res) => {
    const meta = owned(req);
    const which = req.query.source === "1" || !meta.proxyFile ? meta.sourceFile : meta.proxyFile;
    res.sendFile(join(store.dir(meta.id), which)); // supports Range requests for seeking
  }));

  app.post("/api/projects/:id/transcribe", wrap((req, res) => {
    const meta = owned(req);
    const b = (req.body ?? {}) as { provider?: ProviderName; language?: string; script?: "auto" | "roman" | "native"; model?: string; text?: string; presetId?: string; align?: "none" | "whisperx"; enhance?: boolean; emojis?: boolean };
    if (b.provider === "import") throw new HttpError(400, "Use the CLI to import transcript files");
    const params = { provider: b.provider, language: b.language || undefined, script: b.script ?? "auto", model: b.model, text: b.text, align: b.align, enhance: !!b.enhance };
    const job = jobs.submit({ type: "transcribe", owner: req.user, projectId: meta.id, params, retries: 1 }, async (ctx) => {
      const tr = await transcribe({ input: join(store.dir(meta.id), meta.sourceFile), ...params, signal: ctx.signal, onProgress: (f, m) => ctx.progress(f, m) });
      const prev = store.getProject(meta.id);
      let project = createProject({ name: meta.name, transcript: tr, media: meta.media, aspect: aspectFor(meta.media), presetId: b.presetId ?? prev?.style.id });
      if (prev) project = { ...applyPreset(project, prev.style), id: meta.id, createdAt: prev.createdAt };
      else project = { ...project, id: meta.id };
      if (b.emojis) project = applyAutoEmojis(project);
      store.saveProject(meta.id, project);
      return { words: tr.words.length, language: tr.language, provider: tr.provider };
    });
    res.status(202).json(job);
  }));

  app.post("/api/projects/:id/export", wrap((req, res) => {
    const meta = owned(req);
    const project = store.getProject(meta.id);
    if (!project) throw new HttpError(409, "Transcribe the project first");
    const b = (req.body ?? {}) as { format?: string; resolution?: Resolution; fps?: number; crf?: number; preset?: string };
    const format = b.format ?? "mp4";
    if (!["mp4", "mov", "webm", "srt", "vtt", "vtt-words", "ass", "json"].includes(format)) throw new HttpError(400, "Unknown format");
    if (b.resolution && !/^(original|\d{2,5}x\d{2,5})$/.test(b.resolution)) throw new HttpError(400, "Bad resolution");
    if (b.fps != null && !(b.fps >= 1 && b.fps <= 120)) throw new HttpError(400, "Bad fps");
    if (b.crf != null && !(b.crf >= 0 && b.crf <= 51)) throw new HttpError(400, "Bad crf");
    const params = { format, resolution: b.resolution, fps: b.fps, crf: b.crf, x264: b.preset, rev: project.updatedAt };
    const job = jobs.submit({ type: "export", owner: req.user, projectId: meta.id, params, retries: 1 }, async (ctx) => {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const file = `${meta.name.replace(/[^\w-]+/g, "_").slice(0, 40) || "captions"}-${stamp}.${format === "vtt-words" ? "vtt" : format}`;
      const out = join(store.exportsDir(meta.id), file);
      if (["mp4", "mov", "webm"].includes(format)) {
        await exportVideo(project, {
          input: format === "mp4" ? join(store.dir(meta.id), meta.sourceFile) : undefined,
          transparent: format !== "mp4",
          duration: meta.media.duration,
          output: out,
          resolution: b.resolution,
          fps: b.fps,
          crf: b.crf,
          preset: b.preset,
          signal: ctx.signal,
          onProgress: (p) => ctx.progress(p.fraction, `Rendering frame ${p.frame}/${p.frames}`, p.etaSec),
        });
      } else {
        exportSubtitles(project, format as "srt", out);
      }
      return { file };
    });
    res.status(202).json(job);
  }));

  app.get("/api/projects/:id/exports/:file", wrap((req, res) => {
    const meta = owned(req);
    const file = basename(String(req.params.file));
    const p = join(store.exportsDir(meta.id), file);
    if (!existsSync(p)) throw new HttpError(404, "Export not found");
    res.download(p);
  }));

  app.get("/api/jobs", (req, res) => res.json(jobs.list((j) => j.owner === req.user && (!req.query.projectId || j.projectId === req.query.projectId))));
  app.get("/api/jobs/:id", wrap((req, res) => res.json(ownedJob(req))));
  app.post("/api/jobs/:id/cancel", wrap((req, res) => res.json(jobs.cancel(ownedJob(req).id))));
  app.post("/api/jobs/:id/retry", wrap((req, res) => res.json(jobs.retry(ownedJob(req).id))));

  // ---- web UI
  const here = dirname(fileURLToPath(import.meta.url));
  const dist = cfg.webDist ?? resolve(here, "../../../apps/captioner-web/dist");
  if (existsSync(dist)) {
    // hashed assets cache forever; index.html must always revalidate so new builds load
    app.use(express.static(dist, { index: false, setHeaders: (res, p) => res.setHeader("Cache-Control", p.includes(`${"assets"}`) ? "public, max-age=31536000, immutable" : "no-cache") }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.setHeader("Cache-Control", "no-cache").sendFile(join(dist, "index.html")));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof HttpError ? err.status : (err as { code?: string }).code === "LIMIT_FILE_SIZE" ? 413 : 500;
    const message = err instanceof Error ? err.message : "Internal error";
    if (status === 500) console.error(err);
    res.status(status).json({ error: message });
  });

  store.sweepTmp();
  return { app, store, jobs, pairings };
}

export { getPreset };
