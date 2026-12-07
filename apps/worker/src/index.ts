/** @license Copyright (c) 2024 Commit Replay Authors */

// Worker entry: consume the indexing queue and run the pipeline.
//
//   pnpm --filter @commit-replay/worker dev

import http from 'node:http';
import Redis from 'ioredis';
import { loadEnv } from '@commit-replay/config';
import { QueueKeys } from '@commit-replay/shared';
import { createQueue } from './queue.js';
import { runIndexJob } from './pipeline.js';

// OpenTelemetry & Prometheus setup
import { trace } from '@opentelemetry/api';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { ConsoleSpanExporter } from '@opentelemetry/sdk-trace-node';
import client from 'prom-client';

const env = loadEnv();

// Prometheus metrics
const jobCount = new client.Counter({
  name: 'cr_job_total',
  help: 'Total number of jobs processed',
  labelNames: ['status', 'source'],
});

const jobDuration = new client.Histogram({
  name: 'cr_job_duration_seconds',
  help: 'Job processing duration in seconds',
  buckets: [0.1, 0.5, 1, 3, 5, 10, 30, 60],
  labelNames: ['source'],
});

const aiGatewayLatency = new client.Histogram({
  name: 'ai_gateway_latency_seconds',
  help: 'Average latency to AI gateway (kilo-auto)',
  buckets: [0.1, 0.5, 1, 2, 5, 10],
});

client.collectDefaultMetrics();

// OpenTelemetry SDK with console span exporter
const sdk = new NodeSDK({
  traceExporter: new ConsoleSpanExporter(),
  instrumentations: [getNodeAutoInstrumentations()],
});
sdk.start();

const redis = new Redis(env.REDIS_URL, {
  lazyConnect: false,
  maxRetriesPerRequest: null,
  retryStrategy: (times) => Math.min(times * 200, 5_000),
});

redis.on('error', (err) => {
  console.error('[worker] redis error:', err instanceof Error ? err.message : err);
});

const queue = createQueue(redis);

// HTTP server for /metrics endpoint
const metricsServer = http.createServer(async (_req, res) => {
  res.setHeader('Content-Type', client.register.contentType);
  try {
    const metrics = await client.register.metrics();
    res.end(metrics);
  } catch (err) {
    res.statusCode = 500;
    res.end('Failed to generate metrics');
  }
});

metricsServer.listen(9464, () => {
  console.log('[metrics] listening on :9464 (/metrics)');
});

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

    // Record start for OpenTelemetry span
    const span = trace.getActiveSpan();
    if (span) {
      span.addEvent('job_started', { repositoryId: payload.repositoryId });
    }

    try {
      const result = await runIndexJob(payload, queue);
      const duration = (Date.now() - started) / 1000;

      console.log(
        `[worker] ✔ ${label}: ${result.commits} commits → ${result.chapters} chapters, ` +
          `${result.branches} branches, ${result.tags} tags in ${Math.round(duration * 1000)}ms`,
      );

      // Record successful job metrics
      jobCount.inc({ status: 'success', source: payload.source.kind });
      jobDuration.observe({ source: payload.source.kind }, duration);

      if (span) {
        span.setStatus({ code: 1 }); // OK
        span.setAttribute('commits', result.commits);
        span.setAttribute('chapters', result.chapters);
        span.end();
      }

      await queue.ack(payload).catch((err) => {
        console.warn(`[worker] ack failed for ${label}:`, err instanceof Error ? err.message : err);
      });
    } catch (err) {
      const duration = (Date.now() - started) / 1000;
      console.error(`[worker] ✖ ${label} failed:`, err instanceof Error ? err.message : err);

      // Record failed job metrics
      jobCount.inc({ status: 'failure', source: payload.source.kind });

      if (span) {
        span.setStatus({ code: 2, message: err instanceof Error ? err.message : String(err) }); // ERROR
        span.end();
      }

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