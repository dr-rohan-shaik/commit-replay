import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['packages/**/__tests__/**/*.test.ts', 'apps/**/__tests__/**/*.test.ts'],
    setupFiles: [],
    env: {
      DATABASE_URL: 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public',
      FREELLMAPI_API_KEY: 'freellmapi-1737ceba253fc49161b37bbe3847c68e2d4d3c321400817c',
      NODE_ENV: 'test',
    },
    coverage: {
      enabled: process.env.COVERAGE === '1',
      provider: 'v8',
      reporter: ['text', 'text-summary'],
    },
  },
});