/** @license Copyright (c) 2024 Commit Replay Authors */

// Shared config and env validation
import { z } from 'zod';

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
});

// Validation at startup
export function loadEnv(): z.infer<typeof EnvSchema> {
  const result = EnvSchema.safeParse(process.env);
  if (!result.success) {
    throw new Error(`Invalid environment: ${result.error.message}`);
  }
  return result.data;
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
export const env = loadEnv();