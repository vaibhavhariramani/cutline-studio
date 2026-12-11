import { create } from "zustand";
import { ASPECT_SIZES, History, applyPreset, getGroups, shownHeroes, type CaptionGroup, type CaptionProject, type CaptionStyle, type Frame } from "@captioner/core";
import { api, type ProjectMeta } from "./api";

type SaveState = "saved" | "saving" | "dirty" | "error";

interface EditorState {
  meta: ProjectMeta | null;
  project: CaptionProject | null;
  groups: CaptionGroup[];
  /** words currently rendered as hero keywords (explicit or automatic) */
  heroes: Set<string>;
  history: History<CaptionProject> | null;
  canUndo: boolean;
  canRedo: boolean;
  selectedWordId: string | null;
  time: number;
  playing: boolean;
  saveState: SaveState;
  saveError?: string;
  showSafeArea: boolean;
  /** seek request consumed by the preview (decouples UI from the <video> element) */
  seekTo: { t: number; n: number } | null;

  open(meta: ProjectMeta, project: CaptionProject | null): void;
  close(): void;
  /** apply an edit; coalesceKey merges rapid edits (typing, dragging) into one undo step */
  edit(fn: (p: CaptionProject) => CaptionProject, coalesceKey?: string): void;
  setStyle(fn: (s: CaptionStyle) => CaptionStyle, coalesceKey?: string): void;
  undo(): void;
  redo(): void;
  select(id: string | null): void;
  seek(t: number): void;
  setTime(t: number): void;
  setPlaying(p: boolean): void;
  toggleSafeArea(): void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const useEditor = create<EditorState>((set, get) => {
  const apply = (next: CaptionProject) => {
    const h = get().history!;
    set({ project: next, groups: getGroups(next), heroes: shownHeroes(next), canUndo: h.canUndo, canRedo: h.canRedo, saveState: "dirty" });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const p = get().project;
      if (!p) return;
      set({ saveState: "saving" });
      try {
        await api.save(p);
        if (get().project === p) set({ saveState: "saved", saveError: undefined });
      } catch (e) {
        set({ saveState: "error", saveError: (e as Error).message });
      }
    }, 700);
  };

  return {
    meta: null,
    project: null,
    groups: [],
    heroes: new Set(),
    history: null,
    canUndo: false,
    canRedo: false,
    selectedWordId: null,
    time: 0,
    playing: false,
    saveState: "saved",
    showSafeArea: false,
    seekTo: null,

    open(meta, project) {
      set({
        meta,
        project,
        groups: project ? getGroups(project) : [],
        heroes: project ? shownHeroes(project) : new Set(),
        history: project ? new History(project) : null,
        canUndo: false,
        canRedo: false,
        selectedWordId: null,
        time: 0,
        playing: false,
        saveState: "saved",
      });
    },
    close() {
      clearTimeout(saveTimer);
      set({ meta: null, project: null, history: null, groups: [] });
    },
    edit(fn, key) {
      const { project, history } = get();
      if (!project || !history) return;
      const next = fn(project);
      if (next === project) return;
      history.commit(next, key);
      apply(next);
    },
    setStyle(fn, key) {
      get().edit((p) => applyPreset(p, fn(structuredClone(p.style))), key);
    },
    undo() {
      const h = get().history;
      if (h?.canUndo) apply(h.undo());
    },
    redo() {
      const h = get().history;
      if (h?.canRedo) apply(h.redo());
    },
    select(id) {
      set({ selectedWordId: id });
    },
    seek(t) {
      const n = (get().seekTo?.n ?? 0) + 1;
      set({ seekTo: { t: Math.max(0, t), n }, time: Math.max(0, t) });
    },
    setTime(t) {
      set({ time: t });
    },
    setPlaying(p) {
      set({ playing: p });
    },
    toggleSafeArea() {
      set({ showSafeArea: !get().showSafeArea });
    },
  };
});

/** Output frame used for layout: identical numbers in preview and export, so captions match. */
export function projectFrame(p: CaptionProject | null, meta: ProjectMeta | null): Frame {
  const aspect = p?.aspect ?? "9:16";
  if (aspect === "original" && meta?.media.width) return { width: meta.media.width, height: meta.media.height };
  if (aspect === "original") return ASPECT_SIZES["9:16"];
  return ASPECT_SIZES[aspect];
}

export function exportResolution(p: CaptionProject, meta: ProjectMeta): string {
  if (p.aspect === "original") return "original";
  const f = projectFrame(p, meta);
  return `${f.width}x${f.height}`;
}

export const fmtTime = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
};

/** A point inside the word where its entrance has settled and it shows as the active word. */
export const settled = (w: { start: number; end: number }) => w.start + Math.min(0.25, (w.end - w.start) * 0.6);
