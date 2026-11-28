import { defineConfig } from 'vite';

// Der CAM-Kern braucht SharedArrayBuffer – dafür muss die Seite "cross-origin isolated" sein
const isoliert = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, headers: isoliert },
  preview: { headers: isoliert },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  esbuild: { target: 'es2022' },
  optimizeDeps: { esbuildOptions: { target: 'es2022' } },
});
