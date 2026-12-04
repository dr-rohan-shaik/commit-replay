/** @license Copyright (c) 2024 Commit Replay Authors */

// Redis-backed indexing queue.
//
// Reliable-queue pattern: LPUSH to enqueue, BRPOPLPUSH to consume. A job
// being processed lives in the `processing` list until it is acknowledged;
// if the worker dies mid-job, the payload can be recovered from there.

import type Redis from 'ioredis';
import type { IndexEvent, IndexJobPayload } from '@commit-replay/shared';
import { QueueKeys } from '@commit-replay/shared';

export interface QueueHandle {
  /** Push a job onto the pending queue. */
  enqueue(payload: IndexJobPayload): Promise<void>;
  /** Block until a job arrives; resolves null on clean shutdown. */
  take(signal: AbortSignal): Promise<IndexJobPayload | null>;
  /** Remove a finished job from the processing list. */
  ack(payload: IndexJobPayload): Promise<void>;
  /** Publish a progress/completion event. */
  publish(event: IndexEvent): Promise<void>;
  /** How many jobs are waiting. */
  depth(): Promise<number>;
  /** Recover jobs abandoned by a crashed worker back into the queue. */
  recoverOrphans(): Promise<number>;
  close(): Promise<void>;
}

export function createQueue(redis: Redis): QueueHandle {
  return {
    async enqueue(payload) {
      await redis.lpush(QueueKeys.indexJobs, JSON.stringify(payload));
      await redis.publish(QueueKeys.events, JSON.stringify({ type: 'index.progress', jobId: payload.jobId, repositoryId: payload.repositoryId, progress: 0, stage: 'prepare' } satisfies IndexEvent));
    },

    async take(signal) {
      // BRPOPLPUSH with a 1s timeout so an abort signal is honored promptly.
      while (!signal.aborted) {
        const raw = (await redis.brpoplpush(QueueKeys.indexJobs, QueueKeys.indexProcessing, 1)) as string | null;
        if (raw === null) continue;
        try {
          return JSON.parse(raw) as IndexJobPayload;
        } catch (err) {
          // Malformed payload: drop it rather than poison the worker.
          console.error('[queue] dropping malformed payload:', (err as Error).message);
        }
      }
      return null;
    },

    async ack(payload) {
      const n = await redis.lrem(QueueKeys.indexProcessing, 1, JSON.stringify(payload));
      if (n === 0) console.warn('[queue] ack: payload not found in processing list');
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
        const raw = (await redis.rpoplpush(QueueKeys.indexProcessing, QueueKeys.indexJobs)) as string | null;
        if (raw === null) break;
        recovered++;
      }
      return recovered;
    },

    async close() {
      await redis.quit();
    },
  };
}
