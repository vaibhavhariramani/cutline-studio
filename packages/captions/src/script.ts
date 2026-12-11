import type { ScriptKind } from "./types";

const RANGES: Array<[ScriptKind, number, number]> = [
  ["devanagari", 0x0900, 0x097f],
  ["bengali", 0x0980, 0x09ff],
  ["gurmukhi", 0x0a00, 0x0a7f],
  ["gujarati", 0x0a80, 0x0aff],
  ["tamil", 0x0b80, 0x0bff],
  ["telugu", 0x0c00, 0x0c7f],
  ["arabic", 0x0600, 0x06ff],
  ["arabic", 0x0750, 0x077f],
  ["arabic", 0xfb50, 0xfdff],
  ["arabic", 0xfe70, 0xfeff],
];

function scriptOf(cp: number): ScriptKind | null {
  for (const [k, a, b] of RANGES) if (cp >= a && cp <= b) return k;
  if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || (cp >= 0xc0 && cp <= 0x24f)) return "latin";
  return null;
}

/** Dominant script of a string by letter count. Returns "mixed" if two scripts each carry real weight. */
export function detectScript(text: string): ScriptKind {
  const counts = new Map<ScriptKind, number>();
  let total = 0;
  for (const ch of text) {
    const k = scriptOf(ch.codePointAt(0)!);
    if (!k) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
    total++;
  }
  if (!total) return "other";
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const [top, topN] = sorted[0]!;
  const second = sorted[1];
  if (second && second[1] / total > 0.15 && topN / total < 0.85) return "mixed";
  return top;
}

export function isRtl(text: string): boolean {
  return detectScript(text) === "arabic";
}

let segmenter: Intl.Segmenter | null = null;
/** User-perceived characters (grapheme clusters): Devanagari conjuncts and combining marks count once. */
export function graphemes(text: string): string[] {
  if (!segmenter) segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return [...segmenter.segment(text)].map((s) => s.segment);
}

export function graphemeLength(text: string): number {
  return graphemes(text).length;
}

/** Languages Whisper tags that the product prioritises. */
export const SOUTH_ASIAN_LANGS: Record<string, { name: string; script: ScriptKind }> = {
  en: { name: "English", script: "latin" },
  hi: { name: "Hindi / Hinglish", script: "devanagari" },
  mr: { name: "Marathi", script: "devanagari" },
  bn: { name: "Bengali", script: "bengali" },
  ur: { name: "Urdu", script: "arabic" },
  ta: { name: "Tamil", script: "tamil" },
  te: { name: "Telugu", script: "telugu" },
  gu: { name: "Gujarati", script: "gujarati" },
  pa: { name: "Punjabi", script: "gurmukhi" },
};

// ---------- Devanagari -> Roman (Hinglish style) ----------
// Heuristic transliteration for the "Roman Hinglish" review option. This is NOT translation:
// the words stay Hindi, only the script changes. Users can correct the result in the editor.

const VOWELS: Record<string, string> = { "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o", "ऍ": "e" };
const MATRAS: Record<string, string> = { "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ृ": "ri", "ॉ": "o", "ॅ": "e" };
const CONS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh", "ष": "sh", "स": "s", "ह": "h",
};
const NUKTA: Record<string, string> = { "ड": "r", "ढ": "rh", "फ": "f", "ज": "z", "क": "q", "ख": "kh", "ग": "g" };
const DIGITS = "०१२३४५६७८९";
const VIRAMA = "्";
const NUKTA_MARK = "़";

interface Syl {
  c: string;
  v: string | null;
  cluster: boolean;
}

function translitWord(w: string): string {
  const chars = [...w.normalize("NFC")];
  const syls: Syl[] = [];
  let out = "";
  const flush = () => {
    // right-to-left schwa deletion: the final schwa goes; a medial schwa goes when it sits between
    // a vowel-bearing syllable and a single (non-cluster) consonant syllable that keeps its vowel.
    let nextKept = false;
    for (let i = syls.length - 1; i >= 0; i--) {
      const s = syls[i]!;
      if (s.v === null) {
        const last = i === syls.length - 1;
        const nextOk = !last && !syls[i + 1]!.cluster;
        s.v = last || (i > 0 && nextKept && nextOk) ? "" : "a";
      } else if (i === syls.length - 1 && !s.cluster) {
        // Hinglish convention: word-final long vowels are written short (tha, hota, nahi, kabhi)
        if (s.v === "aa") s.v = "a";
        else if (s.v === "ee") s.v = "i";
      }
      nextKept = s.v !== "";
    }
    for (const s of syls) out += s.c + s.v;
    syls.length = 0;
  };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (ch === "ज" && chars[i + 1] === VIRAMA && chars[i + 2] === "ञ") {
      syls.push({ c: "gy", v: null, cluster: true });
      i += 2;
      continue;
    }
    if (CONS[ch]) {
      let c = CONS[ch]!;
      let j = i + 1;
      if (chars[j] === NUKTA_MARK) {
        c = NUKTA[ch] ?? c;
        j++;
      }
      let cluster = false;
      while (chars[j] === VIRAMA && chars[j + 1] && CONS[chars[j + 1]!]) {
        c += CONS[chars[j + 1]!]!;
        cluster = true;
        j += 2;
        if (chars[j] === NUKTA_MARK) j++;
      }
      let v: string | null = null;
      const m = chars[j];
      if (m && MATRAS[m]) {
        v = MATRAS[m]!;
        j++;
      } else if (m === VIRAMA) {
        v = "";
        j++;
      }
      syls.push({ c, v, cluster });
      i = j - 1;
      continue;
    }
    flush();
    if (VOWELS[ch]) out += VOWELS[ch];
    else if (ch === "ं" || ch === "ँ") out += "n";
    else if (ch === "ः") out += "h";
    else if (ch === "।") out += ".";
    else if (DIGITS.includes(ch)) out += String(DIGITS.indexOf(ch));
    else out += ch;
  }
  flush();
  return out;
}

export function devanagariToRoman(text: string): string {
  return text.replace(/[ऀ-ॿ]+/g, (m) => translitWord(m));
}
