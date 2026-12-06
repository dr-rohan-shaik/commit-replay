// Server-side workspace helpers: demo tenancy, repo resolution, audit trail.
//
// GitHub OAuth is not wired yet (credentials pending), so every anonymous
// visitor shares the built-in "demo" workspace. When auth lands, these
// helpers become the seam where the real session user is injected.

import { existsSync } from 'node:fs';
import { join, resolve, isAbsolute } from 'node:path';
import { prisma, Prisma } from '@commit-replay/database';

const DEMO_USER_EMAIL = 'demo@commitreplay.local';
const DEMO_ORG_SLUG = 'demo';

// In-memory fallback IDs for when database is unavailable
const FALLBACK_USER_ID = 'demo_user_fallback';
const FALLBACK_ORG_ID = 'demo_org_fallback';

/** Demo workspace shape returned by getDemoWorkspace */
export interface DemoWorkspace {
  userId: string;
  organizationId: string;
}

/** Check if database is configured and available */
async function isDatabaseAvailable(): Promise<boolean> {
  try {
    // Quick ping: try to count users (cheap operation)
    await prisma.user.findFirst({ select: { id: true } });
    return true;
  } catch {
    return false;
  }
}

/** Idempotently ensure the demo user + organization exist. */
export async function getDemoWorkspace(): Promise<DemoWorkspace> {
  // Check if DATABASE_URL is configured
  if (!process.env.DATABASE_URL) {
    return { userId: FALLBACK_USER_ID, organizationId: FALLBACK_ORG_ID };
  }

  const dbAvailable = await isDatabaseAvailable();
  if (!dbAvailable) {
    return { userId: FALLBACK_USER_ID, organizationId: FALLBACK_ORG_ID };
  }

  try {
    const user = await prisma.user.upsert({
      where: { email: DEMO_USER_EMAIL },
      create: { email: DEMO_USER_EMAIL, name: 'Demo User' },
      update: {},
      select: { id: true },
    });

    const existingOrg = await prisma.organization.findUnique({
      where: { slug: DEMO_ORG_SLUG },
      select: { id: true, ownerId: true },
    });
    if (existingOrg) {
      await ensureDemoMembership(user.id, existingOrg.id);
      await ensureDemoSubscription(user.id);
      return { userId: user.id, organizationId: existingOrg.id };
    }

    const org = await prisma.organization.create({
      data: {
        name: 'Demo Workspace',
        slug: DEMO_ORG_SLUG,
        ownerId: user.id,
        members: { create: { userId: user.id, role: 'OWNER' } },
      },
      select: { id: true },
    });
    await ensureDemoSubscription(user.id);
    return { userId: user.id, organizationId: org.id };
  } catch (err) {
    console.error('[demo workspace] DB init failed, returning fallback:', err instanceof Error ? err.message : err);
    return { userId: FALLBACK_USER_ID, organizationId: FALLBACK_ORG_ID };
  }
}

/** Ensure the demo user holds a membership in the demo organization. */
async function ensureDemoMembership(userId: string, organizationId: string): Promise<void> {
  await prisma.organizationMember.upsert({
    where: { organizationId_userId: { organizationId, userId } },
    create: { userId, organizationId, role: 'OWNER' },
    update: {},
    select: { id: true },
  });
}

/**
 * Demo workspace ships with an active PRO subscription so quota enforcement
 * doesn't break the demo experience. Sentinel subscription id keeps it unique.
 */
async function ensureDemoSubscription(userId: string): Promise<void> {
  const now = new Date();
  await prisma.subscription.upsert({
    where: { stripeSubscriptionId: 'demo_pro_subscription' },
    create: {
      userId,
      stripeSubscriptionId: 'demo_pro_subscription',
      plan: 'PRO',
      status: 'ACTIVE',
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 100 * 365 * 24 * 60 * 60 * 1000),
    },
    update: {},
    select: { id: true },
  });
}

/**
 * Deterministic stand-in GitHub id for repositories added without the GitHub
 * API. Real integration ids are small integers; a 63-bit FNV-1a hash keeps
 * manual entries collision-free in practice and stable across re-adds.
 */
export function syntheticGithubId(owner: string, name: string): bigint {
  let hash = 0xcbf29ce484222325n;
  const input = `${owner}/${name}`.toLowerCase();
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0x7fffffffffffffffn;
  }
  return hash;
}

export interface RepoRef {
  owner: string;
  name: string;
  ref?: string;
}

/** Parse "owner/repo", "owner/repo@branch", or a github.com URL (optionally .git). */
export function parseGithubRef(input: string): RepoRef | null {
  let trimmed = input.trim().replace(/\.git\/?$/i, '');
  if (!trimmed) return null;

  let ref: string | undefined;
  if (!trimmed.startsWith('http')) {
    const at = trimmed.lastIndexOf('@');
    if (at > 0) {
      ref = trimmed.slice(at + 1);
      trimmed = trimmed.slice(0, at);
      if (!ref || !/^[a-z0-9._/-]+$/i.test(ref)) return null;
    }
  }

  const urlMatch = /^https?:\/\/[^/]+\/(.+)$/i.exec(trimmed);
  const path = urlMatch ? urlMatch[1]!.replace(/\/+$/, '') : trimmed;

  const segments = path.split('/');
  if (segments.length !== 2) return null;
  const [owner, name] = segments as [string, string];
  if (!/^[a-z0-9_.-]+$/i.test(owner) || !/^[a-z0-9_.-]+$/i.test(name)) return null;

  return ref ? { owner, name, ref } : { owner, name };
}

/** Locate the monorepo root (walks up until pnpm-workspace.yaml appears). */
export function monorepoRoot(): string {
  let dir = process.cwd();
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = resolve(dir, '..');
    if (parent === dir) return process.cwd();
    dir = parent;
  }
}

/**
 * Resolve a user-supplied local path (absolute, or relative to the monorepo
 * root) and require it to be a git repository. Throws on invalid input.
 * 
 * Security: Only allowed when ALLOW_LOCAL_INDEXING=true (env gate).
 * Prevents arbitrary filesystem access / data exfiltration via git history.
 */
export function resolveLocalGitPath(input: string): string {
  if (process.env.ALLOW_LOCAL_INDEXING !== 'true') {
    throw new Error('Local path indexing is disabled. Set ALLOW_LOCAL_INDEXING=true to enable.');
  }
  const trimmed = input.trim();
  if (!trimmed) throw new Error('path is required');
  const abs = isAbsolute(trimmed) ? trimmed : resolve(monorepoRoot(), trimmed);
  const normalized = abs.replace(new RegExp(`[\\\\/]+$`), '');
  if (!existsSync(join(normalized, '.git'))) {
    throw new Error(`not a git repository (missing .git): ${normalized}`);
  }
  return normalized;
}

/** Fire-and-forget audit trail entry; never blocks or throws on the caller. */
export async function audit(entry: {
  userId?: string;
  organizationId?: string;
  action: string;
  resourceType?: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}): Promise<void> {
  try {
    // Strip undefineds so the payload matches Prisma's unchecked create input.
    const data = Object.fromEntries(
      Object.entries(entry).filter(([, value]) => value !== undefined),
    ) as Prisma.AuditLogUncheckedCreateInput;
    await prisma.auditLog.create({ data });
  } catch (err) {
    console.error('[audit] write failed:', err instanceof Error ? err.message : err);
  }
}
