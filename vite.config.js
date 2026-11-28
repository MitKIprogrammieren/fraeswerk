import { defineConfig } from 'vite';

// Der CAM-Kern braucht SharedArrayBuffer – dafür muss die Seite "cross-origin isolated" sein
const isoliert = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  clearScreen: false,
  // OHNE_ISOLATION=1 simuliert den Aufruf über http im Heimnetz (für den Test)
  server: { port: 1420, strictPort: true, headers: process.env.OHNE_ISOLATION ? {} : isoliert },
  preview: { headers: isoliert },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  esbuild: { target: 'es2022' },
  optimizeDeps: { esbuildOptions: { target: 'es2022' } },
});
