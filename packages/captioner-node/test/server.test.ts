import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { join } from "node:path";
import { createServer } from "../src/server";
import { JobManager } from "../src/jobs";
import { CancelledError } from "../src/media";
import { makeSampleVideo, tempDir } from "./helpers";

describe("job manager", () => {
  it("de-duplicates identical in-flight jobs", async () => {
    const jm = new JobManager(1);
    let runs = 0;
    const worker = async () => {
      runs++;
      await new Promise((r) => setTimeout(r, 50));
      return 1;
    };
    const a = jm.submit({ type: "x", owner: "u", params: { a: 1 } }, worker);
    const b = jm.submit({ type: "x", owner: "u", params: { a: 1 } }, worker);
    expect(b.id).toBe(a.id);
    await jm.wait(a.id);
    expect(runs).toBe(1);
  });
  it("cancels queued and running jobs", async () => {
    const jm = new JobManager(1);
    const slow = jm.submit({ type: "slow", owner: "u", params: 1 }, (ctx) => new Promise((_, rej) => ctx.signal.addEventListener("abort", () => rej(new CancelledError()))));
    const queued = jm.submit({ type: "q", owner: "u", params: 2 }, async () => 1);
    expect(jm.cancel(queued.id)!.state).toBe("cancelled");
    await new Promise((r) => setTimeout(r, 10));
    jm.cancel(slow.id);
    expect((await jm.wait(slow.id)).state).toBe("cancelled");
  });
  it("retries transient failures, then reports the real error", async () => {
    const jm = new JobManager(1);
    let n = 0;
    const ok = jm.submit({ type: "flaky", owner: "u", params: 1, retries: 2 }, async () => {
      if (++n < 2) throw new Error("transient");
      return "ok";
    });
    expect((await jm.wait(ok.id)).state).toBe("succeeded");
    const bad = jm.submit({ type: "bad", owner: "u", params: 1, retries: 1 }, async () => {
      throw new Error("boom");
    });
    const j = await jm.wait(bad.id);
    expect(j.state).toBe("failed");
    expect(j.error).toBe("boom");
    expect(j.attempts).toBe(2);
    expect(j.progress).toBeNull(); // never fabricated
  });
  it("can manually retry a failed job", async () => {
    const jm = new JobManager(1);
    let fail = true;
    const j = jm.submit({ type: "r", owner: "u", params: 1 }, async () => {
      if (fail) throw new Error("no");
      return 1;
    });
    await jm.wait(j.id);
    fail = false;
    jm.retry(j.id);
    expect((await jm.wait(j.id)).state).toBe("succeeded");
  });
});

describe("HTTP API: auth, ownership, upload, transcribe, export", () => {
  let server: Server;
  let base: string;
  let dir: string;
  let video: string;
  const A = { authorization: "Bearer tokA" };
  const B = { authorization: "Bearer tokB" };

  beforeAll(async () => {
    dir = tempDir();
    video = await makeSampleVideo(dir, 3, "360x640");
    process.env.CAPTIONER_TRANSCRIBER = "mock";
    const { app } = createServer({ dataDir: join(dir, "data"), users: "alice:tokA,bob:tokB", rateLimit: 1000 });
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server?.close());

  const upload = async (file: string, headers: Record<string, string>) => {
    const fd = new FormData();
    fd.append("file", new Blob([readFileSync(file)]), file.endsWith(".mp4") ? "clip.mp4" : "clip.txt");
    return fetch(`${base}/api/projects`, { method: "POST", body: fd, headers });
  };
  const waitJob = async (id: string, headers: Record<string, string>) => {
    for (;;) {
      const j = await (await fetch(`${base}/api/jobs/${id}`, { headers })).json();
      if (["succeeded", "failed", "cancelled"].includes(j.state)) return j;
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  it("rejects requests without a valid token", async () => {
    expect((await fetch(`${base}/api/projects`)).status).toBe(401);
    expect((await fetch(`${base}/api/projects`, { headers: { authorization: "Bearer nope" } })).status).toBe(401);
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });

  it("rejects unsupported and malformed uploads", async () => {
    const txt = join(dir, "x.txt");
    writeFileSync(txt, "hello");
    expect((await upload(txt, A)).status).toBe(415);
    const fake = join(dir, "fake.mp4");
    writeFileSync(fake, "definitely not mp4");
    const r = await upload(fake, A);
    expect(r.status).toBe(422);
  });

  it("runs the full workflow and enforces project ownership", async () => {
    const r = await upload(video, A);
    expect(r.status).toBe(201);
    const { meta } = await r.json();
    expect(meta.media.hasVideo).toBe(true);

    // another user cannot see, modify, transcribe or download it
    expect((await fetch(`${base}/api/projects/${meta.id}`, { headers: B })).status).toBe(404);
    expect((await fetch(`${base}/api/projects/${meta.id}/transcribe`, { method: "POST", headers: B })).status).toBe(404);
    expect((await fetch(`${base}/api/projects/${meta.id}/media`, { headers: B })).status).toBe(404);
    expect((await (await fetch(`${base}/api/projects`, { headers: B })).json()).length).toBe(0);

    // export before transcription is refused
    expect((await fetch(`${base}/api/projects/${meta.id}/export`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: "{}" })).status).toBe(409);

    const tj = await (await fetch(`${base}/api/projects/${meta.id}/transcribe`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify({ provider: "mock", text: "hello there this is a test" }) })).json();
    expect((await waitJob(tj.id, A)).state).toBe("succeeded");
    const { project } = await (await fetch(`${base}/api/projects/${meta.id}`, { headers: A })).json();
    expect(project.transcript.words.length).toBe(6);

    // B cannot read A's job
    expect((await fetch(`${base}/api/jobs/${tj.id}`, { headers: B })).status).toBe(404);

    // edit + save, invalid docs rejected
    project.transcript.words[0].text = "Howdy";
    expect((await fetch(`${base}/api/projects/${meta.id}/doc`, { method: "PUT", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify(project) })).status).toBe(200);
    const broken = { ...project, transcript: { ...project.transcript, words: [{ id: "a", text: "x", start: 2, end: 1 }] } };
    expect((await fetch(`${base}/api/projects/${meta.id}/doc`, { method: "PUT", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify(broken) })).status).toBe(400);

    // SRT export + download
    const ej = await (await fetch(`${base}/api/projects/${meta.id}/export`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify({ format: "srt" }) })).json();
    const done = await waitJob(ej.id, A);
    expect(done.state).toBe("succeeded");
    const dl = await fetch(`${base}/api/projects/${meta.id}/exports/${encodeURIComponent(done.result.file)}?token=tokA`);
    expect(dl.status).toBe(200);
    expect(await dl.text()).toMatch(/howdy/i);
    // path traversal in download name is neutralised
    expect((await fetch(`${base}/api/projects/${meta.id}/exports/..%2Fmeta.json`, { headers: A })).status).toBe(404);

    // MP4 export through the API
    const mj = await (await fetch(`${base}/api/projects/${meta.id}/export`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify({ format: "mp4", resolution: "360x640", crf: 30, preset: "ultrafast" }) })).json();
    const md = await waitJob(mj.id, A);
    expect(md.state).toBe("succeeded");
    expect(md.progress).toBe(1);

    expect((await fetch(`${base}/api/projects/${meta.id}`, { method: "DELETE", headers: B })).status).toBe(404);
    expect((await fetch(`${base}/api/projects/${meta.id}`, { method: "DELETE", headers: A })).status).toBe(200);
  });

  it("validates export parameters", async () => {
    const { meta } = await (await upload(video, A)).json();
    const tj = await (await fetch(`${base}/api/projects/${meta.id}/transcribe`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify({ provider: "mock" }) })).json();
    await waitJob(tj.id, A);
    const bad = await fetch(`${base}/api/projects/${meta.id}/export`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify({ format: "exe" }) });
    expect(bad.status).toBe(400);
    const badRes = await fetch(`${base}/api/projects/${meta.id}/export`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify({ resolution: "1080x1920;rm -rf" }) });
    expect(badRes.status).toBe(400);
  });
});

describe("rate limiting", () => {
  it("throttles excessive mutating requests", async () => {
    const dir = tempDir();
    const { app } = createServer({ dataDir: join(dir, "data"), rateLimit: 3 });
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await fetch(`${base}/api/jobs/nope/cancel`, { method: "POST" })).status);
    server.close();
    expect(codes.slice(0, 3)).toEqual([404, 404, 404]);
    expect(codes.slice(3)).toEqual([429, 429]);
  });
});
