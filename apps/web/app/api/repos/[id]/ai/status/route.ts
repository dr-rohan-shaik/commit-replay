import { NextRequest, NextResponse } from 'next/server';
import { isGatewayConfigured } from '@commit-replay/ai';
import { prisma } from '@commit-replay/database';
import { resolveRepo, isResponse } from '@/lib/ai';
import { getUserPlanLimits, checkAIQuota } from '@/lib/billing';

export const dynamic = 'force-dynamic';

/** GET /api/repos/[id]/ai/status — what the UI needs before showing AI affordances. */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id: repoId } = await context.params;
  const resolved = await resolveRepo(req, repoId);
  if (isResponse(resolved)) return resolved;
  const { user } = resolved;

  const [optOut, mine, limits, quota] = await Promise.all([
    prisma.aIConsent.findFirst({
      where: { repositoryId: repoId, consent: false },
      select: { userId: true },
    }),
    prisma.aIConsent.findUnique({
      where: { repositoryId_userId: { repositoryId: repoId, userId: user.id } },
      select: { consent: true },
    }),
    getUserPlanLimits(user.id),
    checkAIQuota(user.id),
  ]);

  return NextResponse.json({
    gatewayConfigured: isGatewayConfigured(),
    enabled: isGatewayConfigured() && !optOut && limits.aiNarration,
    optedOutBy: optOut?.userId ?? null,
    myConsent: mine?.consent ?? null,
    planLimits: {
      aiNarration: limits.aiNarration,
      aiQuotaDaily: limits.aiQuotaDaily,
      aiQuotaUsed: quota.used,
    },
  });
}
