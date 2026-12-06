import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      // Both native Tauri windows are independent HTML entry points.
      input: {
        main: 'index.html',
        focus: 'focus.html',
      },
    },
  },
});
