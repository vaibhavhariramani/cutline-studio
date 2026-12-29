// What a person and an agent need to work on one timeline together: what changed between two versions of a
// project, and editing a video by the words said in it. All pure.
import { cutRanges, mergeRanges, type Range } from './edits';
import { captionWordsOnTimeline } from './captions';
import { clipEnd, mediaOf, r3, trackOf, type Clip, type Project } from './timeline';

export interface Change { id: string; what: 'added' | 'removed' | 'changed'; text: string; start: number; end: number }

const nameOf = (p: Project, c: Clip) => `${c.kind} "${(c.kind === 'text' ? c.text?.content.replace(/\*/g, '') : c.kind === 'caption' ? 'captions' : c.label || mediaOf(p, c.mediaId)?.name || '')?.slice(0, 50)}"`;
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The clips that differ between two versions of a project, each with a short plain description. */
export function describeChanges(before: Project, after: Project): Change[] {
  if (before.clips === after.clips) return [];
  const old = new Map(before.clips.map((c) => [c.id, c])), out: Change[] = [];
  for (const c of after.clips) {
    const o = old.get(c.id), at = { id: c.id, start: r3(c.start), end: r3(clipEnd(c)) };
    old.delete(c.id);
    if (o === c) continue;
    if (!o) { out.push({ ...at, what: 'added', text: `added ${nameOf(after, c)} at ${at.start} to ${at.end} s` }); continue; }
    const did: string[] = [];
    if (o.trackId !== c.trackId) did.push(`moved to track ${trackOf(after, c.trackId)?.name ?? c.trackId}`);
    if (Math.abs(o.start - c.start) > 1e-3) did.push(`now starts at ${at.start} s (was ${r3(o.start)})`);
    if (Math.abs(o.in - c.in) > 1e-3 || Math.abs(o.out - c.out) > 1e-3) did.push(`now runs to ${at.end} s (was ${r3(clipEnd(o))})`);
    if (o.text?.content !== c.text?.content) did.push(`now reads "${c.text?.content}"`);
    else if (!same(o.text, c.text)) did.push('text restyled');
    for (const k of ['speed', 'volume', 'opacity'] as const) if (o[k] !== c[k]) did.push(`${k} ${r3(c[k])}`);
    if (!same(o.transform, c.transform)) did.push(`position ${JSON.stringify(c.transform)}`);
    if (!same(o.keyframes, c.keyframes)) did.push('keyframes changed');
    if (!same(o.effects, c.effects)) did.push('effects changed');
    if (!same(o.transition, c.transition)) did.push(c.transition ? `transition ${c.transition.type}` : 'transition removed');
    if (!same(o.caption, c.caption)) did.push('caption words or style changed');
    if (o.fadeIn !== c.fadeIn || o.fadeOut !== c.fadeOut) did.push(`fades ${c.fadeIn} s in, ${c.fadeOut} s out`);
    if (!same(o.flip, c.flip)) did.push('mirrored');
    if (did.length) out.push({ ...at, what: 'changed', text: `${nameOf(after, c)}: ${did.join(', ')}` });
  }
  for (const o of old.values()) out.push({ id: o.id, what: 'removed', start: r3(o.start), end: r3(clipEnd(o)), text: `removed ${nameOf(before, o)} that was at ${r3(o.start)} s` });
  return out.sort((a, b) => a.start - b.start);
}

// ── editing by transcript ──
export interface SaidWord { key: string; clipId: string; text: string; start: number; end: number; filler: boolean }

// sounds that are never a word of their own, in English and Hinglish
const FILLER = /^(u+[hm]+|e+r+m*|a+h+m+|h+m+|m+h*m+|uh+uh)$/i;

/** Every captioned word in the order it is said, with its place on the timeline. */
export function transcript(p: Project): SaidWord[] {
  return p.clips.filter((c) => c.kind === 'caption' && c.caption && !trackOf(p, c.trackId)?.hidden)
    .flatMap((c) => captionWordsOnTimeline(c).map((w) => ({ key: `${c.id}/${w.id}`, clipId: c.id, text: w.text, start: w.start, end: w.end, filler: FILLER.test(w.text.replace(/[^\p{L}]/gu, '')) })))
    .sort((a, b) => a.start - b.start);
}

/** Pauses between words longer than `min` seconds, leaving `pad` seconds on each side. */
export function wordPauses(words: SaidWord[], { min = 0.6, pad = 0.12 } = {}): Range[] {
  const out: Range[] = [];
  let end = words[0]?.end ?? 0;
  for (const w of words.slice(1)) {
    if (w.start - end >= min) out.push({ start: end + pad, end: w.start - pad });
    end = Math.max(end, w.end);
  }
  return out.filter((r) => r.end - r.start > 0.04);
}

/** The stretches to cut for some words: neighbours join up, and a cut stays clear of the words that remain. */
export function wordRanges(words: SaidWord[], keys: Iterable<string>): Range[] {
  const gone = new Set(keys), out: Range[] = [];
  words.forEach((w, i) => {
    if (!gone.has(w.key)) return;
    const prev = words[i - 1], next = words[i + 1];
    const start = prev && gone.has(prev.key) ? Math.min(prev.end, w.start) : Math.max(prev?.end ?? 0, w.start - 0.04);
    out.push({ start, end: next ? Math.max(start, Math.min(next.start, w.end + 0.04)) : w.end });
  });
  return mergeRanges(out);
}

/** Audio tracks holding the voice the captions were made from: they are cut with the picture, music is not. */
export function voiceTracks(p: Project): string[] {
  const ids = new Set(p.clips.flatMap((c) => (c.caption ? [c.caption.sourceMediaId, ...(c.caption.sourceMediaIds || [])] : [])).filter(Boolean));
  return [...new Set(p.clips.filter((c) => c.kind === 'audio' && ids.has(c.mediaId)).map((c) => c.trackId))];
}

export const cutSpeech = (p: Project, ranges: Range[]): Project => cutRanges(p, ranges, { cutTracks: voiceTracks(p) });
