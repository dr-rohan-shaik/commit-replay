import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { explainFileChange } from '@commit-replay/ai';
import { resolveRepo, isResponse, checkAIEntitlements, recordAIUsage } from '@/lib/ai';

export const dynamic = 'force-dynamic';

/** POST /api/repos/[id]/ai/file-explanation — explain one changed file, cached by file id. */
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

  const body = (await req.json().catch(() => ({}))) as { fileId?: string };
  if (!body.fileId) {
    return NextResponse.json({ error: 'fileId is required' }, { status: 400 });
  }

  const file = await prisma.changedFile.findUnique({
    where: { id: body.fileId },
    include: {
      commit: { select: { sha: true, message: true, authorName: true } },
    },
  });
  if (!file || file.repositoryId !== rid) {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }

  const result = await explainFileChange(rid, repoName, {
    path: file.path,
    oldPath: file.oldPath,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    commit: file.commit,
  });

  await recordAIUsage(user.id);

  return NextResponse.json({
    fileId: file.id,
    explanation: result.text,
    generatedBy: result.generatedBy,
  });
}
