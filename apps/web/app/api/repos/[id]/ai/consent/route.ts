import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { resolveRepo, isResponse } from '@/lib/ai';

export const dynamic = 'force-dynamic';

/**
 * POST /api/repos/[id]/ai/consent — record this user's AI consent for a repo.
 *
 * Body: { consent: boolean }. AI features are enabled unless any member has
 * explicitly opted out; this route is how a member opts in or out.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id: repoId } = await context.params;
  const resolved = await resolveRepo(req, repoId);
  if (isResponse(resolved)) return resolved;
  const { user } = resolved;

  const body = (await req.json().catch(() => ({}))) as { consent?: boolean };
  if (typeof body.consent !== 'boolean') {
    return NextResponse.json({ error: 'consent (boolean) is required' }, { status: 400 });
  }

  const consent = await prisma.aIConsent.upsert({
    where: { repositoryId_userId: { repositoryId: repoId, userId: user.id } },
    create: { repositoryId: repoId, userId: user.id, consent: body.consent, provider: 'freellmapi' },
    update: { consent: body.consent, provider: 'freellmapi' },
  });

  return NextResponse.json({ consent: consent.consent });
}
