import { defineConfig } from 'vitest/config';
// One test run for every package: the editing engine, the caption engine, the captioner CLI/companion,
// and the desktop app's own modules (sending to CapCut and DaVinci Resolve).
export default defineConfig({ test: { include: ['packages/*/test/**/*.test.ts', 'electron/test/**/*.test.ts'], testTimeout: 120000 } });
