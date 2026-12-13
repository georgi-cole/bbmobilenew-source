import { defineConfig } from 'vitest/config'

// The authority spike must work without the app's jsdom/storage/Redux setup.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/live/**/*.test.ts', 'tests/live/**/*.test.ts'],
    exclude: ['src/live/season/**'],
    maxWorkers: 2,
    testTimeout: 15000,
  },
})
