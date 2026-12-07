import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { generatePRSummary } from '@commit-replay/ai';
import { resolveRepo, isResponse, checkAIEntitlements, recordAIUsage } from '@/lib/ai';

export const dynamic = 'force-dynamic';

/** POST /api/repos/[id]/ai/pr-summary — AI summary for one pull request, cached by PR + content. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id: repoId } = await context.params;
  const resolved = await resolveRepo(req, repoId);
  if (isResponse(resolved)) return resolved;
  const { repoId: rid, repoName, user } = resolved;

  // Check AI entitlements
  const entitlement = await checkAIEntitlements(user.id);
  if (entitlement) return entitlement;

  const body = (await req.json().catch(() => ({}))) as { number?: number };
  if (typeof body.number !== 'number') {
    return NextResponse.json({ error: 'number is required' }, { status: 400 });
  }

  const pr = await prisma.pullRequest.findUnique({
    where: { repositoryId_number: { repositoryId: rid, number: body.number } },
    include: {
      commits: {
        orderBy: { authorDate: 'desc' },
        take: 30,
        select: { sha: true, message: true, authorName: true },
      },
    },
  });
  if (!pr) {
    return NextResponse.json({ error: 'Pull request not found' }, { status: 404 });
  }

  const result = await generatePRSummary(rid, repoName, {
    number: pr.number,
    title: pr.title,
    body: pr.body,
    state: pr.state,
    authorName: pr.authorName,
    commits: pr.commits,
  });

  await recordAIUsage(user.id);

  return NextResponse.json({
    number: pr.number,
    summary: result.text,
    generatedBy: result.generatedBy,
  });
}
