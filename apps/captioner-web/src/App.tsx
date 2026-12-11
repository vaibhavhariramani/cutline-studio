import { useCallback, useEffect, useState } from "react";
import { deleteWord, splitGroupAt, toggleEmphasis } from "@captioner/core";
import { api, setToken, type ProjectMeta } from "./api";
import { useEditor } from "./store";
import { Preview } from "./components/Preview";
import { PresetGallery } from "./components/PresetGallery";
import { StylePanel } from "./components/StylePanel";
import { TranscriptPanel } from "./components/TranscriptPanel";
import { Timeline } from "./components/Timeline";
import { ExportPanel, TranscribePanel } from "./components/Jobs";
import { Btn, ProgressBar } from "./components/controls";
import { CompanionChip } from "./components/Connect";

const fmtDur = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export default function App() {
  const meta = useEditor((s) => s.meta);
  const [route, setRoute] = useState(() => location.hash.replace(/^#\/?/, ""));
  useEffect(() => {
    const on = () => setRoute(location.hash.replace(/^#\/?/, ""));
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  const projectId = route.startsWith("p/") ? route.slice(2) : null;
  useEffect(() => {
    if (!projectId) return void useEditor.getState().close();
    if (meta?.id === projectId) return;
    api.get(projectId).then(({ meta, project }) => useEditor.getState().open(meta, project), () => (location.hash = ""));
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (projectId) return meta?.id === projectId ? <Editor /> : <div className="grid h-full place-items-center text-ink-400">Loading project…</div>;
  return <Home />;
}

function Logo() {
  return (
    <div className="flex items-center gap-2">
      <div className="grid h-6 w-6 place-items-center rounded bg-accent text-[13px] font-black text-black">C</div>
      <span className="text-sm font-semibold tracking-tight">captioner</span>
    </div>
  );
}

function Home() {
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ name: string; p: number } | null>(null);
  const [needToken, setNeedToken] = useState(false);
  const [drag, setDrag] = useState(false);

  const load = useCallback(() => {
    api.list().then(setProjects, (e: Error & { status?: number }) => {
      if (e.status === 401) setNeedToken(true);
      else setError(e.message);
    });
  }, []);
  useEffect(load, [load]);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    setUpload({ name: f.name, p: 0 });
    try {
      const { meta } = await api.upload(f, (p) => setUpload({ name: f.name, p }));
      location.hash = `#/p/${meta.id}`;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUpload(null);
    }
  };

  if (needToken)
    return (
      <div className="grid h-full place-items-center">
        <form
          className="w-80 space-y-3 rounded-lg border border-white/10 bg-ink-900 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            setToken(String(new FormData(e.currentTarget).get("t") ?? ""));
            setNeedToken(false);
            load();
          }}
        >
          <Logo />
          <p className="text-xs text-ink-300">This server requires an access token.</p>
          <input name="t" type="password" className="w-full rounded border border-white/10 bg-ink-800 px-2 py-1.5" placeholder="Access token" autoFocus />
          <Btn primary>Continue</Btn>
        </form>
      </div>
    );

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col px-6 py-6">
      <header className="mb-8 flex items-center justify-between">
        <Logo />
        <CompanionChip />
      </header>
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void onFile(e.dataTransfer.files[0]);
        }}
        className={`mb-8 flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-6 py-12 transition ${drag ? "border-accent bg-accent/5" : "border-white/15 hover:border-white/30"}`}
      >
        <input type="file" accept="video/*,audio/*,.mkv,.mov" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
        {upload ? (
          <div className="w-72 space-y-2 text-center">
            <div className="truncate text-sm">Uploading {upload.name}</div>
            <ProgressBar value={upload.p} />
            <div className="font-mono text-xs text-ink-400">{Math.round(upload.p * 100)}%</div>
          </div>
        ) : (
          <>
            <div className="text-base font-semibold">Drop a video to caption</div>
            <div className="mt-1 text-xs text-ink-400">MP4, MOV, MKV, WebM or audio · English, Hinglish, Hindi and Indian languages</div>
          </>
        )}
      </label>
      {error && <div className="mb-4 rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</div>}
      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-400">Projects</h2>
      {projects === null ? (
        <div className="text-xs text-ink-400">Loading…</div>
      ) : projects.length === 0 ? (
        <div className="text-xs text-ink-400">No projects yet. Upload a video to start.</div>
      ) : (
        <div className="divide-y divide-white/5 rounded-lg border border-white/5">
          {projects.map((p) => (
            <div key={p.id} className="flex items-center gap-4 px-3 py-2.5 hover:bg-white/[0.03]">
              <a href={`#/p/${p.id}`} className="min-w-0 flex-1">
                <div className="truncate font-medium">{p.name}</div>
                <div className="text-[11px] text-ink-400">
                  {fmtDur(p.media.duration)} · {p.media.width ? `${p.media.width}×${p.media.height}` : "audio"} · edited {new Date(p.updatedAt).toLocaleString()}
                </div>
              </a>
              <Btn small onClick={async () => {
                if (confirm(`Delete "${p.name}" and its exports? This cannot be undone.`)) {
                  await api.remove(p.id);
                  load();
                }
              }}>Delete</Btn>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type LeftTab = "presets" | "style" | "transcribe" | "export";

function Editor() {
  const meta = useEditor((s) => s.meta)!;
  const project = useEditor((s) => s.project);
  const saveState = useEditor((s) => s.saveState);
  const saveError = useEditor((s) => s.saveError);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const [tab, setTab] = useState<LeftTab>(project ? "presets" : "transcribe");

  useKeyboard();

  const reload = async () => {
    const { meta: m, project: p } = await api.get(meta.id);
    useEditor.getState().open(m, p);
    setTab("presets");
  };

  return (
    <div className="grid h-full grid-rows-[44px_1fr_190px] bg-ink-950">
      <header className="flex items-center gap-4 border-b border-white/5 bg-ink-900 px-3">
        <a href="#" title="All projects"><Logo /></a>
        <span className="text-ink-600">/</span>
        <span className="truncate font-medium">{meta.name}</span>
        <div className="ml-auto flex items-center gap-2">
          <CompanionChip />
          <span className={`text-[11px] ${saveState === "error" ? "text-red-300" : "text-ink-400"}`} title={saveError}>
            {saveState === "saved" ? "Saved" : saveState === "saving" ? "Saving…" : saveState === "dirty" ? "Unsaved" : "Save failed"}
          </span>
          <Btn small disabled={!canUndo} onClick={() => useEditor.getState().undo()} title="Undo (Ctrl+Z)">Undo</Btn>
          <Btn small disabled={!canRedo} onClick={() => useEditor.getState().redo()} title="Redo (Ctrl+Shift+Z)">Redo</Btn>
          <Btn primary small disabled={!project} onClick={() => setTab("export")}>Export</Btn>
        </div>
      </header>
      <div className="grid min-h-0 grid-cols-[300px_1fr_340px]">
        <aside className="flex min-h-0 flex-col border-r border-white/5 bg-ink-900">
          <nav className="flex border-b border-white/5 text-xs">
            {(["presets", "style", "transcribe", "export"] as LeftTab[]).map((t) => (
              <button
                key={t}
                disabled={!project && t !== "transcribe"}
                onClick={() => setTab(t)}
                className={`flex-1 py-2 capitalize disabled:opacity-30 ${tab === t ? "border-b-2 border-accent text-white" : "text-ink-400 hover:text-white"}`}
              >
                {t}
              </button>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === "presets" && project && <div className="p-3"><PresetGallery /></div>}
            {tab === "style" && project && <StylePanel />}
            {tab === "transcribe" && <TranscribePanel onDone={reload} />}
            {tab === "export" && project && <ExportPanel />}
          </div>
        </aside>
        <main className="min-h-0 min-w-0"><Preview /></main>
        <aside className="min-h-0 border-l border-white/5 bg-ink-900">
          {project ? (
            <TranscriptPanel />
          ) : (
            <div className="p-4 text-xs text-ink-400">Transcribe the video to get an editable, word-timed transcript here.</div>
          )}
        </aside>
      </div>
      <footer className="min-h-0 border-t border-white/5 bg-ink-900">
        {project ? <Timeline /> : <div className="p-4 text-xs text-ink-400">The timeline appears after transcription.</div>}
      </footer>
    </div>
  );
}

function useKeyboard() {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const s = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        s.redo();
      } else if (e.key === " ") {
        e.preventDefault();
        s.setPlaying(!s.playing);
      } else if (e.key === "j" || e.key === "J") s.seek(s.time - 2);
      else if (e.key === "l" || e.key === "L") s.seek(s.time + 2);
      else if (e.key === "ArrowLeft") s.seek(s.time - (e.shiftKey ? 1 : 1 / 30));
      else if (e.key === "ArrowRight") s.seek(s.time + (e.shiftKey ? 1 : 1 / 30));
      else if (e.key === "g" || e.key === "G") s.toggleSafeArea();
      else if (s.selectedWordId && (e.key === "e" || e.key === "E")) s.edit((p) => toggleEmphasis(p, s.selectedWordId!));
      else if (s.selectedWordId && (e.key === "s" || e.key === "S")) s.edit((p) => splitGroupAt(p, s.selectedWordId!));
      else if (s.selectedWordId && (e.key === "Delete" || e.key === "Backspace")) {
        s.edit((p) => deleteWord(p, s.selectedWordId!));
        s.select(null);
      } else if (e.key === "Escape") s.select(null);
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);
}
