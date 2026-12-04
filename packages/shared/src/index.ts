/** @license Copyright (c) 2024 Commit Replay Authors */

// Shared Zod extensions
import { z } from 'zod';

export const Result = {
  ok: <T>(value: T) => ({ ok: true as const, value }),
  err: <E>(error: E) => ({ ok: false as const, error }),
  isOk: <T, E>(result: { ok: boolean; value?: T; error?: E }): result is { ok: true; value: T } =>
    result.ok === true,
};

export const Schemas = {
  // Validated at package boundaries
  url: z.string().url(),
  email: z.string().email(),
  sha: z.string().regex(/^[a-f0-9]{40}$/),
  shortSha: z.string().regex(/^[a-f0-9]{7,40}$/),
};

// Result type helpers
export type Result<T, E = Error> =
  | { ok: true; value: T }
  | { ok: false; error: E };