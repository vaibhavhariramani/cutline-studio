import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The page is loaded from disk by Electron, so asset paths must be relative.
// `--mode demo` builds the same editor as a web page, with src/demo/bridge.js in place of the Electron side.
const demo = { name: 'demo-bridge', transformIndexHtml: { order: 'pre', handler: (html) => html.replace('<script type="module"', '<script type="module" src="/src/demo/bridge.js"></script>\n    <script type="module"') } };
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'demo' ? [demo] : [])],
  base: './',
  build: { outDir: mode === 'demo' ? 'dist-demo' : 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: { port: 5183, strictPort: true },
}));
