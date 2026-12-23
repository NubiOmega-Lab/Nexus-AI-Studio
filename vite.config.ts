import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  envPrefix: ['VITE_', 'TAURI_'],
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: [
        '**/*.zip', '**/*.7z', '**/*.rar',
        '**/dist/**', '**/node_modules/**', '**/.git/**',
        '**/test-results/**', '**/playwright-report/**',
      ],
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    css: true,
  },
});
