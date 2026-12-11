import type { CaptionProject, MediaInfo } from "@captioner/core";

export interface ProjectMeta {
  id: string;
  owner: string;
  name: string;
  sourceFile: string;
  proxyFile?: string;
  media: MediaInfo;
  createdAt: string;
  updatedAt: string;
}

export interface Job {
  id: string;
  type: string;
  projectId?: string;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number | null;
  message: string;
  etaSec: number | null;
  error?: string;
  result?: { file?: string; words?: number; language?: string; provider?: string };
}

// ---------------- backend location ----------------
// "same-origin": the editor is served by the companion/server itself.
// "companion": the editor is a hosted static page; all work happens in `captioner serve` on the user's machine.
export type BackendMode = "same-origin" | "companion";
export const DEFAULT_COMPANION = "http://127.0.0.1:5180";
let mode: BackendMode = "same-origin";
let BASE = "";

const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string | null) {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      /* private mode: pairing lasts for this tab only */
    }
  },
};

export function backend() {
  return { mode, base: BASE };
}

/** Decide where the API lives. Hosted builds (VITE_HOSTED=1) or ?companion= always use the local companion. */
export async function detectBackend(): Promise<BackendMode> {
  const forced = new URLSearchParams(location.search).get("companion");
  if (forced || import.meta.env.VITE_HOSTED === "1") {
    mode = "companion";
    BASE = (forced || store.get("captioner.companionUrl") || DEFAULT_COMPANION).replace(/\/+$/, "");
    return mode;
  }
  try {
    const r = await fetch("/api/health");
    const j = (await r.json()) as { ok?: boolean };
    if (r.ok && j.ok) {
      mode = "same-origin";
      BASE = "";
      return mode;
    }
  } catch {
    /* static host without an API */
  }
  mode = "companion";
  BASE = (store.get("captioner.companionUrl") || DEFAULT_COMPANION).replace(/\/+$/, "");
  return mode;
}

const tokenKey = () => (mode === "companion" ? `captioner.pair:${BASE}` : "captioner.token");
export function getToken(): string | null {
  return store.get(tokenKey());
}
export function setToken(t: string | null) {
  store.set(tokenKey(), t);
}

/** Thrown when the companion says this browser is not (or no longer) paired. */
export class NotPairedError extends Error {}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const t = getToken();
  if (t) headers.authorization = `Bearer ${t}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const r = await fetch(BASE + path, { method, headers, body: payload });
  if (!r.ok) {
    const err = await r.json().catch(() => ({ error: r.statusText }));
    if (r.status === 401 && (err as { pairing?: boolean }).pairing) {
      setToken(null);
      window.dispatchEvent(new Event("captioner:unpaired"));
      throw new NotPairedError("This browser is not paired with your computer");
    }
    throw Object.assign(new Error((err as { error?: string }).error ?? r.statusText), { status: r.status });
  }
  return (await r.json()) as T;
}

/** URL usable in <video src> / <a href> (adds ?token= because those cannot send headers). */
export function authed(path: string): string {
  const t = getToken();
  return BASE + (t ? `${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(t)}` : path);
}

export interface Hello {
  app: string;
  version: string;
  paired: boolean;
  originAllowed: boolean;
}

export const api = {
  health: () => req<{ ok: boolean; auth: boolean }>("GET", "/api/health"),
  /** Is the companion running, and is this page paired / allowed to pair? Never throws for "not running": returns null. */
  async hello(): Promise<Hello | null> {
    try {
      const t = getToken();
      const r = await fetch(`${BASE}/api/companion/hello`, { headers: t ? { authorization: `Bearer ${t}` } : {} });
      return r.ok ? ((await r.json()) as Hello) : null;
    } catch {
      return null;
    }
  },
  pairRequest: () => req<{ ok: boolean; expiresInSec: number }>("POST", "/api/companion/pair/request"),
  async pairConfirm(code: string): Promise<void> {
    const { token } = await req<{ token: string }>("POST", "/api/companion/pair/confirm", { code });
    setToken(token);
  },
  forget() {
    setToken(null);
  },
  list: () => req<ProjectMeta[]>("GET", "/api/projects"),
  get: (id: string) => req<{ meta: ProjectMeta; project: CaptionProject | null }>("GET", `/api/projects/${id}`),
  save: (p: CaptionProject) => req<{ ok: boolean }>("PUT", `/api/projects/${p.id}/doc`, p),
  remove: (id: string) => req<{ ok: boolean }>("DELETE", `/api/projects/${id}`),
  transcribe: (id: string, body: Record<string, unknown>) => req<Job>("POST", `/api/projects/${id}/transcribe`, body),
  export: (id: string, body: Record<string, unknown>) => req<Job>("POST", `/api/projects/${id}/export`, body),
  job: (id: string) => req<Job>("GET", `/api/jobs/${id}`),
  jobs: (projectId: string) => req<Job[]>("GET", `/api/jobs?projectId=${encodeURIComponent(projectId)}`),
  cancel: (id: string) => req<Job>("POST", `/api/jobs/${id}/cancel`),
  retry: (id: string) => req<Job>("POST", `/api/jobs/${id}/retry`),
  /** Upload with real byte-level progress (XHR exposes upload progress; fetch does not). */
  upload(file: File, onProgress: (f: number) => void): Promise<{ meta: ProjectMeta; proxyJob?: Job }> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${BASE}/api/projects`);
      const t = getToken();
      if (t) xhr.setRequestHeader("authorization", `Bearer ${t}`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () => {
        const body = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(new Error(body.error ?? `Upload failed (${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error("Network error during upload"));
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", file.name.replace(/\.[^.]+$/, ""));
      xhr.send(fd);
    });
  },
};

/** Poll a job until it finishes, calling back on every update. */
export async function followJob(id: string, onUpdate: (j: Job) => void, signal?: AbortSignal): Promise<Job> {
  for (;;) {
    const j = await api.job(id);
    onUpdate(j);
    if (j.state === "succeeded" || j.state === "failed" || j.state === "cancelled") return j;
    if (signal?.aborted) return j;
    await new Promise((r) => setTimeout(r, 700));
  }
}
