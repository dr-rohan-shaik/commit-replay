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

// ---------------------------------------------------------------------------
// Indexing job contract (web ⇄ worker, via Redis queue)
// ---------------------------------------------------------------------------

/** Where the worker should obtain the git history from. */
export type IndexSource =
  | { kind: 'github'; /** https clone URL */ cloneUrl: string; /** branch to build the replay from */ ref?: string; /** GitHub App installation ID for private repo access */ installationId?: number }
  /** Local path — used for fixtures and development. */
  | { kind: 'local'; path: string };

export interface IndexJobPayload {
  /** IndexingJob.id in Postgres. */
  jobId: string;
  /** Repository.id the results belong to. */
  repositoryId: string;
  source: IndexSource;
  /** Attempt number (1-based). Incremented on each retry. */
  attempt: number;
  /** Optional idempotency key to prevent duplicate enqueueing. */
  idempotencyKey?: string;
}

export interface IndexProgressEvent {
  type: 'index.progress';
  jobId: string;
  repositoryId: string;
  /** 0–100 */
  progress: number;
  stage: 'prepare' | 'history' | 'commits' | 'graph' | 'chapters' | 'finalize';
  /** Commits persisted so far (stage "commits"). */
  checkpoint?: number;
}

export interface IndexCompleteEvent {
  type: 'index.complete';
  jobId: string;
  repositoryId: string;
  commits: number;
  chapters: number;
  branches: number;
  tags: number;
  /** Wall-clock duration in ms. */
  durationMs: number;
}

export interface IndexFailedEvent {
  type: 'index.failed';
  jobId: string;
  repositoryId: string;
  error: string;
}

export type IndexEvent = IndexProgressEvent | IndexCompleteEvent | IndexFailedEvent;

/** Redis keys shared between producers and consumers. */
export const QueueKeys = {
  /** List of pending IndexJobPayload JSON. */
  indexJobs: 'cr:queue:index',
  /** In-flight jobs (reliable queue via RPOPLPUSH). */
  indexProcessing: 'cr:queue:index:processing',
  /** Pub/sub channel for IndexEvent JSON. */
  events: 'cr:events',
} as const;
