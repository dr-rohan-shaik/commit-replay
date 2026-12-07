import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { generateCommitSummary } from '@commit-replay/ai';
import { resolveRepo, isResponse, checkAIEntitlements, recordAIUsage } from '@/lib/ai';

export const dynamic = 'force-dynamic';

/** POST /api/repos/[id]/ai/commit-summary — AI summary for one commit, cached by SHA. */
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

  const body = (await req.json().catch(() => ({}))) as { sha?: string };
  if (!body.sha) {
    return NextResponse.json({ error: 'sha is required' }, { status: 400 });
  }

  const commit = await prisma.commit.findUnique({
    where: { repositoryId_sha: { repositoryId: rid, sha: body.sha } },
    include: { changedFiles: { take: 20, select: { path: true, additions: true, deletions: true } } },
  });
  if (!commit) {
    return NextResponse.json({ error: 'Commit not found' }, { status: 404 });
  }

  const result = await generateCommitSummary(rid, repoName, {
    sha: commit.sha,
    message: commit.message,
    authorName: commit.authorName,
    insertions: commit.insertions,
    deletions: commit.deletions,
    files: commit.changedFiles,
  });

  await recordAIUsage(user.id);

  return NextResponse.json({
    sha: commit.sha,
    summary: result.text,
    generatedBy: result.generatedBy,
  });
}
