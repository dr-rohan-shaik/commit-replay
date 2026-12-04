import { defineConfig } from '@prisma/config';

export default defineConfig({
  earlyAccess: true,
  datasource: {
    url: process.env.DATABASE_URL || "postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public",
  },
});
