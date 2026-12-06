/** @license Copyright (c) 2024 Commit Replay Authors */

// Shared config and env validation
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  GITHUB_TOKEN: z.string().optional(),
  SESSION_SECRET: z.string().optional(),
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
  OPENAI_API_KEY: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
});

/**
 * Minimal .env loader: walks up from `startDir` to the filesystem root and
 * loads the first `.env` found into process.env (without overriding values
 * already set in the environment).
 */
export function loadDotEnv(startDir: string = process.cwd()): string | undefined {
  let dir = startDir;
  for (;;) {
    const file = join(dir, '.env');
    if (existsSync(file)) {
      for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
        if (!m || line.trimStart().startsWith('#')) continue;
        const key = m[1]!;
        let value = m[2] ?? '';
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if (process.env[key] === undefined && value !== '') process.env[key] = value;
      }
      return file;
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

// Validation at startup
let cachedEnv: z.infer<typeof EnvSchema> | undefined;

export function loadEnv(): z.infer<typeof EnvSchema> {
  loadDotEnv();
  const result = EnvSchema.safeParse(process.env);
  if (!result.success) {
    const missing = result.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment (missing or invalid: ${missing}) — copy .env.example to .env`);
  }
  return result.data;
}

/** Cached, validated environment. Throws on first access if misconfigured. */
export function getEnv(): z.infer<typeof EnvSchema> {
  return (cachedEnv ??= loadEnv());
}
