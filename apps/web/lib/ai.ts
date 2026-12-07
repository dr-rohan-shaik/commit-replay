// Shared plumbing for the AI feature routes.
//
// Every AI route: authenticate → authorize → resolve repository → check entitlements
// → run the feature → record usage → report `generatedBy` so the UI can show provenance.
// AI failures never surface as 5xx: the engine degrades to deterministic output.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { getCurrentUser, requireRepoAccess, type AuthenticatedUser } from '@/lib/session';
import { checkFeatureAccess, checkAIQuota, recordUsage } from '@/lib/billing';
import { UsageType } from '@commit-replay/database';

export interface RepoContext {
  repoId: string;
  repoName: string;
  user: AuthenticatedUser;
}

/** Authenticate + authorize + resolve the repository. Returns a response to short-circuit with, or the context. */
export async function resolveRepo(
  req: NextRequest,
  repoId: string,
): Promise<RepoContext | NextResponse> {
  const user = await getCurrentUser(req.headers);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await requireRepoAccess(repoId, user);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Forbidden';
    const status = msg.includes('not found') ? 404 : 403;
    return NextResponse.json({ error: msg }, { status });
  }

  const repo = await prisma.repository.findUnique({
    where: { id: repoId },
    select: { owner: true, name: true },
  });
  if (!repo) {
    return NextResponse.json({ error: 'Repository not found' }, { status: 404 });
  }

  return { repoId, repoName: `${repo.owner}/${repo.name}`, user };
}

/** Check AI entitlements for a user. Returns a 403 response if not allowed, or null if OK. */
export async function checkAIEntitlements(userId: string): Promise<NextResponse | null> {
  const hasAI = await checkFeatureAccess(userId, 'aiNarration');
  if (!hasAI) {
    return NextResponse.json(
      { error: 'AI features require a Pro or Max plan. Upgrade to unlock AI narration.' },
      { status: 403 }
    );
  }
  const quota = await checkAIQuota(userId);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: `Daily AI quota exceeded (${quota.used}/${quota.limit}). Resets at midnight UTC.` },
      { status: 429 }
    );
  }
  return null;
}

/** Record AI usage after successful generation. */
export async function recordAIUsage(userId: string): Promise<void> {
  await recordUsage(userId, UsageType.AI_TOKENS_USED, 1);
}

export function isResponse(value: unknown): value is NextResponse {
  return value instanceof NextResponse;
}
