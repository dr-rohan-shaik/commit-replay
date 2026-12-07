/** @license Copyright (c) 2024 Commit Replay Authors */

// Worker entry: consume the indexing queue and run the pipeline.
//
//   pnpm --filter @commit-replay/worker dev

import Redis from 'ioredis';
import { loadEnv } from '@commit-replay/config';
import { QueueKeys } from '@commit-replay/shared';
import { createQueue } from './queue.js';
import { runIndexJob } from './pipeline.js';

const env = loadEnv();

const redis = new Redis(env.REDIS_URL, {
  lazyConnect: false,
  maxRetriesPerRequest: null,
  retryStrategy: (times) => Math.min(times * 200, 5_000),
});

redis.on('error', (err) => {
  console.error('[worker] redis error:', err instanceof Error ? err.message : err);
});

const queue = createQueue(redis);

// Graceful shutdown: finish the current job, then exit.
const shutdown = new AbortController();
let shuttingDown = false;

function onSignal(name: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[worker] ${name} received — finishing current work …`);
  shutdown.abort();
}

process.on('SIGINT', () => onSignal('SIGINT'));
process.on('SIGTERM', () => onSignal('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[worker] unhandled rejection:', reason);
});

async function main(): Promise<void> {
  const recovered = await queue.recoverOrphans();
  if (recovered > 0) console.log(`[worker] recovered ${recovered} orphaned job(s) from a previous run`);

  console.log(`[worker] redis ${env.REDIS_URL} · queue "${QueueKeys.indexJobs}" · pid ${process.pid}`);

  while (!shutdown.signal.aborted) {
    const payload = await queue.take(shutdown.signal);
    if (!payload) continue;

    const label = `repo ${payload.repositoryId} (job ${payload.jobId})`;
    console.log(`[worker] ▶ indexing ${label} via ${payload.source.kind} (attempt ${payload.attempt ?? 1})`);
    const started = Date.now();
    try {
      const result = await runIndexJob(payload, queue);
      console.log(
        `[worker] ✔ ${label}: ${result.commits} commits → ${result.chapters} chapters, ` +
          `${result.branches} branches, ${result.tags} tags in ${Date.now() - started}ms`,
      );
      await queue.ack(payload).catch((err) => {
        console.warn(`[worker] ack failed for ${label}:`, err instanceof Error ? err.message : err);
      });
    } catch (err) {
      console.error(`[worker] ✖ ${label} failed:`, err instanceof Error ? err.message : err);
      await queue.requeue(payload).catch((requeueErr) => {
        console.error(`[worker] requeue failed for ${label}:`, requeueErr instanceof Error ? requeueErr.message : requeueErr);
      });
    }
  }

  console.log('[worker] shutting down');
  await Promise.allSettled([queue.close(), prismaDisconnect()]);
}

async function prismaDisconnect(): Promise<void> {
  const { prisma } = await import('@commit-replay/database');
  await prisma.$disconnect();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[worker] fatal:', err);
    process.exit(1);
  });
