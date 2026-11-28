import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Split heavyweight vendor SDKs so the Firebase engine code stays cacheable
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-firebase-ai': ['firebase/ai'],
          'vendor-firebase-firestore': ['firebase/firestore'],
          'vendor-firebase-core': [
            'firebase/app',
            'firebase/auth',
            'firebase/app-check',
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/testSetup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/engine/**/*.ts', 'src/storage/**/*.ts'],
      exclude: ['src/**/__tests__/**'],
    },
  },
});
