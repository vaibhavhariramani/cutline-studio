import { newId } from "@captioner/core";
import { CancelledError } from "./media";

export type JobState = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface Job<R = unknown> {
  id: string;
  type: string;
  owner: string;
  projectId?: string;
  key: string;
  params: unknown;
  state: JobState;
  /** 0..1, or null when the worker cannot measure real progress */
  progress: number | null;
  message: string;
  etaSec: number | null;
  attempts: number;
  error?: string;
  result?: R;
  createdAt: string;
  finishedAt?: string;
}

export interface JobContext {
  signal: AbortSignal;
  progress: (fraction: number | null, message?: string, etaSec?: number | null) => void;
}

type Worker<R> = (ctx: JobContext) => Promise<R>;

interface Internal {
  job: Job;
  worker: Worker<unknown>;
  ctrl: AbortController;
  retries: number;
}

/**
 * In-process job queue with concurrency limit, de-duplication, cancellation and bounded automatic retry.
 * Job state is reported truthfully: progress stays null unless the worker reports a measured value.
 */
export class JobManager {
  private jobs = new Map<string, Internal>();
  private queue: string[] = [];
  private running = 0;

  constructor(private concurrency = 1, private onChange?: (job: Job) => void) {}

  submit<R>(opts: { type: string; owner: string; projectId?: string; params: unknown; retries?: number }, worker: Worker<R>): Job<R> {
    const key = `${opts.owner}:${opts.projectId ?? ""}:${opts.type}:${JSON.stringify(opts.params)}`;
    // the same request while one is in flight returns the existing job instead of starting a duplicate
    for (const it of this.jobs.values()) {
      if (it.job.key === key && (it.job.state === "queued" || it.job.state === "running")) return it.job as Job<R>;
    }
    const job: Job<R> = {
      id: newId("job"),
      type: opts.type,
      owner: opts.owner,
      projectId: opts.projectId,
      key,
      params: opts.params,
      state: "queued",
      progress: null,
      message: "Queued",
      etaSec: null,
      attempts: 0,
      createdAt: new Date().toISOString(),
    };
    this.jobs.set(job.id, { job, worker: worker as Worker<unknown>, ctrl: new AbortController(), retries: opts.retries ?? 0 });
    this.queue.push(job.id);
    this.emit(job);
    this.pump();
    return job;
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id)?.job;
  }

  list(filter: (j: Job) => boolean = () => true): Job[] {
    return [...this.jobs.values()].map((i) => i.job).filter(filter);
  }

  cancel(id: string): Job | undefined {
    const it = this.jobs.get(id);
    if (!it) return undefined;
    if (it.job.state === "queued") {
      this.queue = this.queue.filter((q) => q !== id);
      this.finish(it, "cancelled");
    } else if (it.job.state === "running") {
      it.ctrl.abort();
    }
    return it.job;
  }

  /** Re-run a finished (failed/cancelled) job with the same worker and params. */
  retry(id: string): Job | undefined {
    const it = this.jobs.get(id);
    if (!it || it.job.state === "queued" || it.job.state === "running" || it.job.state === "succeeded") return it?.job;
    it.ctrl = new AbortController();
    Object.assign(it.job, { state: "queued", progress: null, message: "Queued (retry)", error: undefined, etaSec: null, finishedAt: undefined });
    this.queue.push(id);
    this.emit(it.job);
    this.pump();
    return it.job;
  }

  /** Wait for a job to reach a terminal state. */
  wait(id: string): Promise<Job> {
    return new Promise((resolve) => {
      const check = () => {
        const j = this.get(id);
        if (!j || ["succeeded", "failed", "cancelled"].includes(j.state)) resolve(j!);
        else setTimeout(check, 50);
      };
      check();
    });
  }

  private emit(job: Job) {
    this.onChange?.(job);
  }

  private finish(it: Internal, state: JobState, error?: string) {
    it.job.state = state;
    it.job.finishedAt = new Date().toISOString();
    it.job.etaSec = null;
    if (error) it.job.error = error;
    it.job.message = state === "succeeded" ? "Done" : state === "cancelled" ? "Cancelled" : "Failed";
    if (state === "succeeded") it.job.progress = 1;
    this.emit(it.job);
  }

  private pump() {
    while (this.running < this.concurrency && this.queue.length) {
      const id = this.queue.shift()!;
      const it = this.jobs.get(id);
      if (!it || it.job.state !== "queued") continue;
      this.running++;
      void this.execute(it).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  private async execute(it: Internal) {
    const job = it.job;
    for (;;) {
      job.state = "running";
      job.attempts++;
      job.message = "Starting";
      this.emit(job);
      try {
        job.result = await it.worker({
          signal: it.ctrl.signal,
          progress: (f, m, eta) => {
            if (f != null) job.progress = Math.max(0, Math.min(1, f));
            if (m) job.message = m;
            job.etaSec = eta ?? null;
            this.emit(job);
          },
        });
        this.finish(it, "succeeded");
        return;
      } catch (e) {
        if (e instanceof CancelledError || it.ctrl.signal.aborted) {
          this.finish(it, "cancelled");
          return;
        }
        const msg = e instanceof Error ? e.message : String(e);
        if (job.attempts <= it.retries) {
          job.message = `Attempt ${job.attempts} failed, retrying: ${msg}`;
          job.progress = null;
          this.emit(job);
          await new Promise((r) => setTimeout(r, 500 * job.attempts));
          continue;
        }
        this.finish(it, "failed", msg);
        return;
      }
    }
  }
}
