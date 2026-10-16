// Builds the Microsoft Store package (release/*.appx).
// The package identity must match the one Partner Center reserved for the app: put those three
// values in store-identity.json (see docs/MICROSOFT_STORE.md). Without that file a test identity
// is used, which is fine for checking the build but cannot be submitted.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const file = path.join(root, 'store-identity.json');
const id = fs.existsSync(file)
  ? JSON.parse(fs.readFileSync(file, 'utf8'))
  : { identityName: 'CutlineStudio.Test', publisher: 'CN=CutlineStudioTest', publisherDisplayName: 'Cutline Studio (test build)' };
for (const k of ['identityName', 'publisher', 'publisherDisplayName']) if (!id[k]) throw new Error(`store-identity.json is missing "${k}"`);
if (!fs.existsSync(file)) console.log('No store-identity.json: building with a TEST identity (not for submission).');

const cli = require.resolve('electron-builder/cli.js', { paths: [root] });
const r = spawnSync(process.execPath, [cli, '--win', 'appx', '--x64',
  `--config.appx.identityName=${id.identityName}`, `--config.appx.publisher=${id.publisher}`, `--config.appx.publisherDisplayName=${id.publisherDisplayName}`],
  { cwd: root, stdio: 'inherit' });
process.exit(r.status ?? 1);
