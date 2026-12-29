// Caption clips: animated, word-timed captions drawn by the captioner engine (@captioner/core).
//
// A caption clip sits on a caption track. Its words are timed in seconds from the clip's start, so moving or
// trimming the clip moves its captions with it. Grouping (which words share a caption) and style (a captioner
// preset, possibly customised) live on the clip too, so every caption clip can look different.
import {
  applyPreset as applyCaptionPreset, getGroups, getPreset, groupingFromStyle, normalizeWords,
  type CaptionProject, type CaptionStyle, type GroupingOptions, type ScriptKind, type Word,
} from '@captioner/core';
import { clipDuration, freeTrack, snap, sourceTimeAt, uid, type Clip, type Project } from './timeline';

export interface CaptionData {
  language: string;
  script: ScriptKind;
  /** seconds from the clip's start */
  words: Word[];
  grouping: GroupingOptions;
  style: CaptionStyle;
  /** where the words came from (e.g. "faster-whisper:small:cuda", "whisper.cpp:base", "manual") */
  provider?: string;
  /** the media the words were transcribed from, if any */
  sourceMediaId?: string;
  /** the same, when the words came from several files */
  sourceMediaIds?: string[];
}

export const DEFAULT_CAPTION_PRESET = 'dynamic-pop';

export function captionData(words: Word[], opts: { language?: string; script?: ScriptKind; presetId?: string; provider?: string; sourceMediaId?: string; sourceMediaIds?: string[] } = {}): CaptionData {
  const style = getPreset(opts.presetId ?? DEFAULT_CAPTION_PRESET);
  return {
    language: opts.language ?? 'en',
    script: opts.script ?? 'latin',
    words: normalizeWords(words),
    grouping: groupingFromStyle(style),
    style,
    provider: opts.provider,
    sourceMediaId: opts.sourceMediaId,
    ...(opts.sourceMediaIds ? { sourceMediaIds: opts.sourceMediaIds } : {}),
  };
}

/**
 * Map words timed in a media file's own seconds onto a clip that plays that file: keep the words the clip shows
 * (between its in and out points) and re-time them to the clip's timeline position and speed. Returns timeline
 * seconds.
 */
export function wordsOnTimeline(sourceWords: Word[], clip: Clip): Word[] {
  const sp = clip.speed || 1;
  const out: Word[] = [];
  for (const w of sourceWords) {
    if (w.end <= clip.in || w.start >= clip.out) continue;
    const s = Math.max(w.start, clip.in), e = Math.min(w.end, clip.out);
    out.push({ ...w, start: clip.start + (s - clip.in) / sp, end: clip.start + (e - clip.in) / sp });
  }
  return out;
}

/** Add a caption clip covering [start, start + duration); words are given in timeline seconds. */
export function addCaptionClip(p: Project, timelineWords: Word[], opts: { start?: number; duration?: number; presetId?: string; language?: string; script?: ScriptKind; provider?: string; sourceMediaId?: string; sourceMediaIds?: string[]; trackId?: string } = {}): { project: Project; clip: Clip } {
  if (!timelineWords.length) throw new Error('No words to caption');
  const fps = p.settings.fps || 30;
  const start = snap(opts.start ?? Math.max(0, timelineWords[0]!.start - 0.1), fps);
  const end = opts.duration != null ? start + opts.duration : timelineWords[timelineWords.length - 1]!.end + 0.6;
  const r = freeTrack(p, 'caption', start, end, opts.trackId);
  const local = timelineWords.map((w) => ({ ...w, start: Math.max(0, w.start - start), end: Math.max(0, w.end - start) }));
  const clip: Clip = {
    id: uid('c'), trackId: r.trackId, kind: 'caption', start, in: 0, out: end - start, speed: 1, volume: 0, opacity: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0,
    caption: captionData(local, opts), label: local.slice(0, 6).map((w) => w.text).join(' '),
  };
  return { project: { ...r.project, clips: [...r.project.clips, clip] }, clip };
}

/** A captioner project view of a caption clip, so captioner's edits, grouping and exporters work on it. */
export function asCaptionProject(clip: Clip, p: Project): CaptionProject {
  const cd = clip.caption!;
  return {
    version: 1, id: clip.id, name: clip.label || 'Captions',
    transcript: { language: cd.language, script: cd.script, words: cd.words, provider: cd.provider },
    grouping: cd.grouping, style: cd.style, aspect: 'original',
    media: { duration: clipDuration(clip), width: p.settings.width, height: p.settings.height, fps: p.settings.fps, hasVideo: true, hasAudio: true },
    createdAt: '', updatedAt: '',
  };
}

/** Apply a captioner edit (setWordText, splitGroupAt, applyPreset, …) to a caption clip. */
export function editCaption(p: Project, clipId: string, fn: (cp: CaptionProject) => CaptionProject): Project {
  const c = p.clips.find((x) => x.id === clipId);
  if (!c?.caption) return p;
  const next = fn(asCaptionProject(c, p));
  const caption: CaptionData = { ...c.caption, words: next.transcript.words, script: next.transcript.script, language: next.transcript.language, grouping: next.grouping, style: next.style };
  return { ...p, clips: p.clips.map((x) => (x.id === clipId ? { ...x, caption, label: caption.words.slice(0, 6).map((w) => w.text).join(' ') } : x)) };
}

export function setCaptionPreset(p: Project, clipId: string, presetId: string): Project {
  return editCaption(p, clipId, (cp) => applyCaptionPreset(cp, getPreset(presetId)));
}

/** A captioner project with the clip's words in timeline seconds: what subtitle files (SRT/VTT/ASS) are made from. */
export function subtitleProject(clip: Clip, p: Project): CaptionProject {
  const cp = asCaptionProject(clip, p);
  const end = clip.start + clipDuration(clip);
  const words = cp.transcript.words
    .map((w) => ({ ...w, start: clip.start + w.start, end: Math.min(end, clip.start + w.end) }))
    .filter((w) => w.start < end);
  return { ...cp, transcript: { ...cp.transcript, words } };
}

/** Words of a caption clip in timeline seconds (for search and the assistant). */
export function captionWordsOnTimeline(clip: Clip): Word[] {
  return (clip.caption?.words || []).map((w) => ({ ...w, start: clip.start + w.start, end: clip.start + w.end }));
}

export const captionGroups = (clip: Clip) => (clip.caption ? getGroups({ transcript: { language: '', script: 'latin', words: clip.caption.words }, grouping: clip.caption.grouping } as CaptionProject) : []);

/** Source seconds of media under a video clip at a timeline time (handy for transcribing what is on the timeline). */
export const sourceAt = sourceTimeAt;
