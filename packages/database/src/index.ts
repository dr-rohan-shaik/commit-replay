/** @license Copyright (c) 2024 Commit Replay Authors */

// Database client singleton (Prisma 7 driver-adapter style).
//
// The client is created lazily via Proxy: ESM import order must not force a
// connection (or require DATABASE_URL) before environment loading happens —
// e.g. Next.js route collection, tests, and the worker all import modules
// before .env is read.

import { PrismaClient } from './generated/prisma/index.js';
import { PrismaPg } from '@prisma/adapter-pg';

declare global {
  // Allow global-injected PrismaClient to avoid HMR multiple instantiations.
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
}

function createClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set — copy .env.example to .env');
  }
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({
    adapter,
    log: ['error', 'warn'],
  });
}

function getClient(): PrismaClient {
  const instance = globalThis.__prisma ?? createClient();
  if (process.env.NODE_ENV !== 'production') globalThis.__prisma = instance;
  return instance;
}

export { Prisma, Plan, SubscriptionStatus, UsageType } from './generated/prisma/index.js';
export type { ChangedFile, Replay } from './generated/prisma/index.js';

function lazyPrisma(): PrismaClient {
  return new Proxy({} as PrismaClient, {
    get(_target, prop) {
      const client = getClient();
      const value = Reflect.get(client as object, prop, client);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(client) : value;
    },
    has(_target, prop) {
      return Reflect.has(getClient() as object, prop);
    },
    set(_target, prop, value) {
      (getClient() as unknown as Record<string | symbol, unknown>)[prop] = value;
      return true;
    },
    getPrototypeOf() {
      return Reflect.getPrototypeOf(getClient() as object);
    },
    ownKeys() {
      return Reflect.ownKeys(getClient() as object);
    },
  });
}

export const prisma: PrismaClient = lazyPrisma();
