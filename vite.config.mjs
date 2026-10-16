import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The page is loaded from disk by Electron, so asset paths must be relative.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: { port: 5183, strictPort: true },
});
