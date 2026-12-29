// Imports CapCut drafts from the command line:  node scripts/import-capcut.cjs <output folder> [draft name…]
const { importDrafts, defaultRoot } = require('../electron/import-capcut.cjs');
const [out, ...names] = process.argv.slice(2);
if (!out) { console.error('usage: node scripts/import-capcut.cjs <output folder> [draft name…]'); process.exit(1); }
importDrafts({ root: process.env.CAPCUT_DRAFTS || defaultRoot(), out, names: names.length ? names : undefined, onProgress: (p) => p.name && console.error(`${p.done + 1}/${p.total} ${p.name}`) })
  .then((r) => { console.log(JSON.stringify({ ...r, files: r.files.length }, null, 1)); if (r.failed.length) process.exitCode = 1; });
