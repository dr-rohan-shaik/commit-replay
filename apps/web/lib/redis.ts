// Redis handle for the web app: enqueueing index jobs and subscribing to
// worker events. Reuses one connection; pub/sub subscribers get a duplicate
// (Redis pub/sub requires a dedicated connection in subscriber mode).

import Redis from 'ioredis';
import { loadDotEnv } from '@commit-replay/config';

loadDotEnv();

declare global {
  var __webRedis: Redis | undefined;
}

function createRedis(): Redis {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error('REDIS_URL is not set — copy .env.example to .env');
  return new Redis(url, {
    maxRetriesPerRequest: null,
    retryStrategy: (times) => Math.min(times * 200, 5_000),
    lazyConnect: false,
  });
}

export function redis(): Redis {
  globalThis.__webRedis ??= createRedis();
  return globalThis.__webRedis;
}

/** A dedicated connection for pub/sub subscriptions (caller closes it). */
export function redisSubscriber(): Redis {
  return redis().duplicate();
}
