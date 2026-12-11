import { useEffect, useState } from "react";
import { SOUTH_ASIAN_LANGS } from "@captioner/core";
import { api, authed, followJob, type Job } from "../api";
import { exportResolution, useEditor } from "../store";
import { Btn, ProgressBar, Row, Section, Select, Toggle } from "./controls";

export function JobStatus({ job, onCancel, onRetry }: { job: Job; onCancel?: () => void; onRetry?: () => void }) {
  const active = job.state === "queued" || job.state === "running";
  return (
    <div className="space-y-1.5 rounded border border-white/10 bg-ink-850 p-2">
      <div className="flex items-center justify-between text-[11px]">
        <span className="truncate text-ink-300">{job.state === "failed" ? "Failed" : job.message || job.state}</span>
        <span className="font-mono text-ink-400">
          {job.progress != null && active ? `${Math.round(job.progress * 100)}%` : ""}
          {job.etaSec != null && active ? ` · ${Math.ceil(job.etaSec)}s left` : ""}
        </span>
      </div>
      {active && <ProgressBar value={job.progress} />}
      {job.error && <div className="whitespace-pre-wrap break-words text-[11px] text-red-300">{job.error}</div>}
      <div className="flex gap-1.5">
        {active && onCancel && <Btn small onClick={onCancel}>Cancel</Btn>}
        {(job.state === "failed" || job.state === "cancelled") && onRetry && <Btn small onClick={onRetry}>Retry</Btn>}
      </div>
    </div>
  );
}

/** Watch a job by id; returns live state. */
function useJob(initial: Job | null, onDone?: (j: Job) => void) {
  const [job, setJob] = useState<Job | null>(initial);
  useEffect(() => setJob(initial), [initial]);
  useEffect(() => {
    if (!initial) return;
    const ctrl = new AbortController();
    followJob(initial.id, setJob, ctrl.signal).then((j) => !ctrl.signal.aborted && onDone?.(j));
    return () => ctrl.abort();
  }, [initial?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return job;
}

export function TranscribePanel({ onDone }: { onDone: () => void }) {
  const meta = useEditor((s) => s.meta)!;
  const hasProject = useEditor((s) => !!s.project);
  const [language, setLanguage] = useState("auto");
  const [script, setScript] = useState<"auto" | "roman" | "native">("auto");
  const [model, setModel] = useState("small");
  const [provider, setProvider] = useState("default");
  const [enhance, setEnhance] = useState(false);
  const [emojis, setEmojis] = useState(false);
  const [started, setStarted] = useState<Job | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const job = useJob(started, (j) => j.state === "succeeded" && onDone());
  // Roman output is available where we can transliterate (Devanagari) or steer Whisper (Hinglish)
  const nativeName = language === "auto" ? "Native script" : (({ hi: "Devanagari", mr: "Devanagari", bn: "Bengali", ur: "Urdu (Nastaliq)", ta: "Tamil", te: "Telugu", gu: "Gujarati", pa: "Gurmukhi", en: "Latin" }) as Record<string, string>)[language] ?? "Native script";
  const romanOk = language === "auto" || language === "hi" || language === "mr";
  useEffect(() => {
    if (!romanOk && script === "roman") setScript("auto");
  }, [romanOk, script]);

  useEffect(() => {
    // resume a transcription already running for this project (e.g. after a reload)
    api.jobs(meta.id).then((js) => {
      const running = js.find((j) => j.type === "transcribe" && (j.state === "running" || j.state === "queued"));
      if (running) setStarted(running);
    });
  }, [meta.id]);

  const start = async () => {
    setErr(null);
    try {
      setStarted(
        await api.transcribe(meta.id, {
          language: language === "auto" ? undefined : language,
          script,
          model,
          provider: provider === "default" ? undefined : provider,
          enhance,
          emojis,
        }),
      );
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const busy = job && (job.state === "queued" || job.state === "running");
  return (
    <Section title={hasProject ? "Re-transcribe" : "Language settings"}>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-[11px] text-ink-300">What language is spoken?</span>
          <Select value={language} options={[["auto", "Auto-detect"], ...Object.entries(SOUTH_ASIAN_LANGS).map(([k, v]) => [k, v.name] as [string, string])]} onChange={setLanguage} />
        </label>
        <label className="space-y-1" title="Which script the captions are written in. The words are never translated.">
          <span className="text-[11px] text-ink-300">Writing system?</span>
          <Select
            value={script}
            options={[["auto", "As spoken"], ...(romanOk ? [["roman", "Roman (Hinglish)"] as ["roman", string]] : []), ["native", nativeName]]}
            onChange={(v) => setScript(v)}
          />
        </label>
      </div>
      <Toggle label="Audio enhancement" hint="Clean up noise, rumble and quiet speech before transcribing" value={enhance} onChange={setEnhance} />
      <Toggle label="Emojis" hint="Add a matching emoji to a key word, at most one per caption. Editable later." value={emojis} onChange={setEmojis} />
      <Row label="Model" hint="Bigger = more accurate, slower">
        <Select value={model} options={[["base", "base (fast)"], ["small", "small"], ["medium", "medium"], ["large-v3", "large-v3 (best)"], ["turbo", "large-v3-turbo"]]} onChange={setModel} />
      </Row>
      <Row label="Engine">
        <Select value={provider} options={[["default", "Server default"], ["local", "Local faster-whisper"], ["service", "Transcription service"], ["openai", "OpenAI API"]]} onChange={setProvider} />
      </Row>
      {hasProject && <p className="text-[11px] text-ink-400">Re-transcribing replaces the transcript and word edits. Style is kept.</p>}
      <Btn primary disabled={!!busy} onClick={start}>{busy ? "Transcribing…" : hasProject ? "Re-transcribe" : "Transcribe"}</Btn>
      {err && <div className="text-[11px] text-red-300">{err}</div>}
      {job && <JobStatus job={job} onCancel={() => api.cancel(job.id)} onRetry={async () => setStarted(await api.retry(job.id))} />}
    </Section>
  );
}

export function ExportPanel() {
  const meta = useEditor((s) => s.meta)!;
  const project = useEditor((s) => s.project)!;
  const saveState = useEditor((s) => s.saveState);
  const [format, setFormat] = useState("mp4");
  const [resolution, setResolution] = useState<string>(() => exportResolution(project, meta));
  const [fps, setFps] = useState("source");
  const [quality, setQuality] = useState("18");
  const [started, setStarted] = useState<Job | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const job = useJob(started);
  useEffect(() => setResolution(exportResolution(project, meta)), [project.aspect]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setErr(null);
    try {
      setStarted(await api.export(meta.id, { format, resolution, fps: fps === "source" ? undefined : Number(fps), crf: Number(quality) }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const video = ["mp4", "mov", "webm"].includes(format);
  const busy = job && (job.state === "queued" || job.state === "running");
  return (
    <Section title="Export">
      <Row label="Format">
        <Select
          value={format}
          onChange={setFormat}
          options={[
            ["mp4", "MP4 with burned-in captions"],
            ["mov", "Transparent overlay (ProRes 4444 .mov)"],
            ["webm", "Transparent overlay (VP9 .webm)"],
            ["srt", "SRT subtitles"],
            ["vtt", "WebVTT"],
            ["vtt-words", "WebVTT with word timing"],
            ["ass", "ASS (styled, animated)"],
            ["json", "Timeline JSON (Cutline Studio / NLE plugins)"],
          ]}
        />
      </Row>
      {video && (
        <>
          <Row label="Resolution">
            <Select value={resolution} onChange={setResolution} options={[["original", "Original"], ["1080x1920", "1080 × 1920"], ["1920x1080", "1920 × 1080"], ["1080x1080", "1080 × 1080"], ["1080x1350", "1080 × 1350"], ["720x1280", "720 × 1280"]]} />
          </Row>
          <Row label="Frame rate">
            <Select value={fps} onChange={setFps} options={[["source", "Same as source"], ["24", "24"], ["25", "25"], ["30", "30"], ["60", "60"]]} />
          </Row>
          {format === "mp4" && (
            <Row label="Quality">
              <Select value={quality} onChange={setQuality} options={[["14", "Very high (CRF 14)"], ["18", "High (CRF 18)"], ["22", "Balanced (CRF 22)"], ["26", "Small file (CRF 26)"]]} />
            </Row>
          )}
        </>
      )}
      <Btn primary disabled={!!busy || saveState === "saving" || saveState === "dirty"} onClick={start} title={saveState !== "saved" ? "Waiting for changes to save" : undefined}>
        {busy ? "Exporting…" : "Export"}
      </Btn>
      {err && <div className="text-[11px] text-red-300">{err}</div>}
      {job && <JobStatus job={job} onCancel={() => api.cancel(job.id)} onRetry={async () => setStarted(await api.retry(job.id))} />}
      {job?.state === "succeeded" && job.result?.file && (
        <a className="block rounded bg-accent px-3 py-1.5 text-center text-xs font-semibold text-black" href={authed(`/api/projects/${meta.id}/exports/${encodeURIComponent(job.result.file)}`)}>
          Download {job.result.file}
        </a>
      )}
    </Section>
  );
}
