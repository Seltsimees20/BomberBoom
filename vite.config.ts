import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative paths, so the built site works at any address.
  base: './',
  // All of the game is one file, so that it also starts without internet.
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  // Only these three: a repository may still have the ones from when there were more of them.
  test: { include: ['tests/{engine,net,plant}.test.ts'], environment: 'node', testTimeout: 60_000 },
});
