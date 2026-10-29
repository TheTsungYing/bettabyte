import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset URLs so the built index.html works from any local folder (Lively).
  base: './',
  // Models are assets: `?url` in the app, `?inline` in tests that check the shipped model.
  assetsInclude: ['**/*.glb'],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // three.js alone is ~540 kB minified; the bundle loads from local disk, not the network.
    chunkSizeWarningLimit: 1024,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
