/** @license Copyright (c) 2024 Commit Replay Authors */

// Redis-backed indexing queue.
//
// Reliable-queue pattern: LPUSH to enqueue, BRPOPLPUSH to consume. A job
// being processed lives in the `processing` list until it is acknowledged;
// if the worker dies mid-job, the payload can be recovered from there.
// Retries are bounded; jobs exceeding MAX_RETRIES are moved to a dead-letter list.

import type Redis from 'ioredis';
import type { IndexEvent, IndexJobPayload } from '@commit-replay/shared';
import { QueueKeys } from '@commit-replay/shared';

const MAX_RETRIES = 3;
const DEAD_LETTER_KEY = 'cr:queue:index:dead-letter';

export interface QueueHandle {
  /** Push a job onto the pending queue. Returns false if idempotency key already exists. */
  enqueue(payload: IndexJobPayload): Promise<boolean>;
  /** Block until a job arrives; resolves null on clean shutdown. */
  take(signal: AbortSignal): Promise<IndexJobPayload | null>;
  /** Remove a finished job from the processing list. */
  ack(payload: IndexJobPayload): Promise<void>;
  /** Re-queue a failed job (increments attempt). Returns true if re-queued, false if moved to dead-letter. */
  requeue(payload: IndexJobPayload): Promise<boolean>;
  /** Publish a progress/completion event. */
  publish(event: IndexEvent): Promise<void>;
  /** How many jobs are waiting. */
  depth(): Promise<number>;
  /** Recover jobs abandoned by a crashed worker back into the queue (increments attempt). */
  recoverOrphans(): Promise<number>;
  close(): Promise<void>;
}

export function createQueue(redis: Redis): QueueHandle {
  return {
    async enqueue(payload) {
      // Idempotency: if key provided, only enqueue if not already present
      if (payload.idempotencyKey) {
        const added = await redis.sadd('cr:idempotency:index', payload.idempotencyKey);
        if (added === 0) {
          console.log('[queue] duplicate idempotency key, skipping enqueue:', payload.idempotencyKey);
          return false;
        }
      }
      await redis.lpush(QueueKeys.indexJobs, JSON.stringify(payload));
      await redis.publish(QueueKeys.events, JSON.stringify({ type: 'index.progress', jobId: payload.jobId, repositoryId: payload.repositoryId, progress: 0, stage: 'prepare' } satisfies IndexEvent));
      return true;
    },

    async take(signal) {
      // BRPOPLPUSH with a 1s timeout so an abort signal is honored promptly.
      while (!signal.aborted) {
        let raw: string | null = null;
        try {
          raw = (await redis.brpoplpush(QueueKeys.indexJobs, QueueKeys.indexProcessing, 1)) as string | null;
        } catch (err) {
          if (signal.aborted) break;
          console.warn('[queue] take error, backing off:', err instanceof Error ? err.message : err);
          await new Promise((r) => setTimeout(r, 1_000));
          continue;
        }
        if (raw === null) continue;
        try {
          return JSON.parse(raw) as IndexJobPayload;
        } catch (err) {
          // Malformed payload: drop it rather than poison the worker.
          console.error('[queue] dropping malformed payload:', (err as Error).message);
          await redis.lrem(QueueKeys.indexProcessing, 1, raw).catch(() => {});
        }
      }
      return null;
    },

    async ack(payload) {
      const n = await redis.lrem(QueueKeys.indexProcessing, 1, JSON.stringify(payload));
      if (n === 0) console.warn('[queue] ack: payload not found in processing list');
      // Clean up idempotency key on success
      if (payload.idempotencyKey) {
        await redis.srem('cr:idempotency:index', payload.idempotencyKey).catch(() => {});
      }
    },

    async requeue(payload) {
      const nextAttempt = (payload.attempt ?? 1) + 1;
      if (nextAttempt > MAX_RETRIES) {
        // Move to dead-letter
        const dlPayload = { ...payload, attempt: nextAttempt, failedAt: new Date().toISOString() };
        await redis.lpush(DEAD_LETTER_KEY, JSON.stringify(dlPayload));
        await redis.lrem(QueueKeys.indexProcessing, 1, JSON.stringify(payload));
        if (payload.idempotencyKey) {
          await redis.srem('cr:idempotency:index', payload.idempotencyKey).catch(() => {});
        }
        console.error(`[queue] job ${payload.jobId} exceeded max retries (${MAX_RETRIES}), moved to dead-letter`);
        return false;
      }
      // Re-queue with incremented attempt
      const nextPayload = { ...payload, attempt: nextAttempt };
      await redis.lpush(QueueKeys.indexJobs, JSON.stringify(nextPayload));
      await redis.lrem(QueueKeys.indexProcessing, 1, JSON.stringify(payload));
      console.log(`[queue] re-queued job ${payload.jobId} (attempt ${nextAttempt}/${MAX_RETRIES})`);
      return true;
    },

    async publish(event) {
      await redis.publish(QueueKeys.events, JSON.stringify(event));
    },

    async depth() {
      return redis.llen(QueueKeys.indexJobs);
    },

    async recoverOrphans() {
      let recovered = 0;
      for (;;) {
        // rpoplpush moves the raw payload into the jobs list atomically; we
        // then remove that copy and re-push with an incremented attempt so a
        // recovered job exists exactly once.
        const raw = (await redis.rpoplpush(QueueKeys.indexProcessing, QueueKeys.indexJobs)) as string | null;
        if (raw === null) break;
        try {
          const payload = JSON.parse(raw) as IndexJobPayload;
          const nextAttempt = (payload.attempt ?? 1) + 1;
          const removed = await redis.lrem(QueueKeys.indexJobs, 1, raw);
          if (removed === 0) continue;
          if (nextAttempt > MAX_RETRIES) {
            // Same limit as requeue(): a job that keeps crashing the worker
            // must land in the dead-letter list, not loop across restarts.
            await redis.lpush(DEAD_LETTER_KEY, JSON.stringify({ ...payload, attempt: nextAttempt, failedAt: new Date().toISOString() }));
            if (payload.idempotencyKey) {
              await redis.srem('cr:idempotency:index', payload.idempotencyKey).catch(() => {});
            }
            console.error(`[queue] job ${payload.jobId} exceeded max retries (${MAX_RETRIES}) on recovery, moved to dead-letter`);
          } else {
            await redis.lpush(QueueKeys.indexJobs, JSON.stringify({ ...payload, attempt: nextAttempt }));
            recovered++;
          }
        } catch {
          // If malformed, drop it
        }
      }
      return recovered;
    },

    async close() {
      await redis.quit();
    },
  };
}
