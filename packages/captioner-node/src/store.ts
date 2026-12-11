import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { validateProject, type CaptionProject, type MediaInfo } from "@captioner/core";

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

export const DEFAULT_DATA_DIR = join(homedir(), ".captioner", "data");

const ID_RE = /^[\w-]{1,80}$/;

/**
 * File-system project store: data/projects/<id>/{meta.json, project.json, source.*, proxy.mp4, exports/}.
 * Writes are atomic (write temp + rename). Swap for Postgres + S3 behind the same methods in a hosted deployment.
 */
export class ProjectStore {
  readonly root: string;
  constructor(dataDir = process.env.CAPTIONER_DATA_DIR ?? DEFAULT_DATA_DIR) {
    this.root = resolve(dataDir);
    mkdirSync(join(this.root, "projects"), { recursive: true });
    mkdirSync(join(this.root, "tmp"), { recursive: true });
  }

  get tmpDir() {
    return join(this.root, "tmp");
  }

  dir(id: string): string {
    if (!ID_RE.test(id)) throw new Error("Bad project id");
    return join(this.root, "projects", id);
  }

  exportsDir(id: string): string {
    const d = join(this.dir(id), "exports");
    mkdirSync(d, { recursive: true });
    return d;
  }

  private writeJson(path: string, data: unknown) {
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    renameSync(tmp, path);
  }

  createMeta(meta: ProjectMeta) {
    mkdirSync(this.dir(meta.id), { recursive: true });
    this.writeJson(join(this.dir(meta.id), "meta.json"), meta);
  }

  getMeta(id: string): ProjectMeta | null {
    const p = join(this.dir(id), "meta.json");
    return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as ProjectMeta) : null;
  }

  updateMeta(id: string, patch: Partial<ProjectMeta>): ProjectMeta {
    const m = this.getMeta(id);
    if (!m) throw new Error("Project not found");
    const next = { ...m, ...patch, id: m.id, owner: m.owner, updatedAt: new Date().toISOString() };
    this.writeJson(join(this.dir(id), "meta.json"), next);
    return next;
  }

  getProject(id: string): CaptionProject | null {
    const p = join(this.dir(id), "project.json");
    return existsSync(p) ? validateProject(JSON.parse(readFileSync(p, "utf8"))) : null;
  }

  saveProject(id: string, project: CaptionProject) {
    validateProject(project);
    if (project.id !== id) throw new Error("Project id mismatch");
    this.writeJson(join(this.dir(id), "project.json"), project);
    this.updateMeta(id, { name: project.name });
  }

  list(owner: string): ProjectMeta[] {
    const base = join(this.root, "projects");
    return readdirSync(base)
      .filter((d) => ID_RE.test(d))
      .map((d) => this.getMeta(d))
      .filter((m): m is ProjectMeta => !!m && m.owner === owner)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  delete(id: string) {
    rmSync(this.dir(id), { recursive: true, force: true });
  }

  /** Remove abandoned upload temp files older than maxAgeMs. */
  sweepTmp(maxAgeMs = 6 * 3600_000) {
    for (const f of readdirSync(this.tmpDir)) {
      const p = join(this.tmpDir, f);
      const age = Date.now() - Number(f.split("-")[0] ?? 0);
      if (Number.isFinite(age) && age > maxAgeMs) rmSync(p, { force: true, recursive: true });
    }
  }
}
