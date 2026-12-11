import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { GlobalFonts } from "@napi-rs/canvas";

const require = createRequire(import.meta.url);

/** [package, family] — full TTFs ship inside @expo-google-fonts packages, so no network is needed at render time. */
const FONT_PACKAGES: Array<[string, string]> = [
  ["inter", "Inter"],
  ["montserrat", "Montserrat"],
  ["poppins", "Poppins"],
  ["anton", "Anton"],
  ["playfair-display", "Playfair Display"],
  ["noto-sans-devanagari", "Noto Sans Devanagari"],
  ["instrument-serif", "Instrument Serif"],
];

let done = false;
export const loadedFonts: string[] = [];

function pkgDir(pkg: string): string | null {
  try {
    return dirname(require.resolve(`@expo-google-fonts/${pkg}/package.json`));
  } catch {
    return null;
  }
}

/** Register bundled fonts (and any in $CAPTIONER_FONTS_DIR) with the canvas. Safe to call repeatedly. */
export function registerFonts(): string[] {
  if (done) return loadedFonts;
  done = true;
  for (const [pkg, family] of FONT_PACKAGES) {
    const dir = pkgDir(pkg);
    if (!dir) continue;
    for (const sub of readdirSync(dir, { withFileTypes: true })) {
      // upright and italic faces register under one family; the file's own style flag selects between them
      if (!sub.isDirectory() || !/^\d{3}[A-Za-z]+(_Italic)?$/.test(sub.name)) continue;
      for (const f of readdirSync(join(dir, sub.name))) {
        if (!f.endsWith(".ttf")) continue;
        // registerFromPath is unreliable on Windows for some paths; registering the bytes always works
        if (GlobalFonts.register(readFileSync(join(dir, sub.name, f)), family)) loadedFonts.push(`${family} ${sub.name.slice(0, 3)}`);
      }
    }
  }
  const extra = process.env.CAPTIONER_FONTS_DIR;
  if (extra && existsSync(extra)) GlobalFonts.loadFontsFromDir(extra);
  return loadedFonts;
}
