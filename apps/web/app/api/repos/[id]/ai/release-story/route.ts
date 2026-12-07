import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { generateReleaseStory } from '@commit-replay/ai';
import { resolveRepo, isResponse, checkAIEntitlements, recordAIUsage } from '@/lib/ai';

export const dynamic = 'force-dynamic';

/**
 * POST /api/repos/[id]/ai/release-story — narrate what a release contains.
 *
 * Commits are bounded by the previous tag: everything after the previous
 * tag's commit, up to and including this release's tagged commit. Cached by
 * tag name + commit count.
 */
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

  const body = (await req.json().catch(() => ({}))) as {
    releaseId?: string;
    tagName?: string;
  };
  if (!body.releaseId && !body.tagName) {
    return NextResponse.json({ error: 'releaseId or tagName is required' }, { status: 400 });
  }

  const release = await prisma.release.findFirst({
    where: { repositoryId: rid, ...(body.releaseId ? { id: body.releaseId } : { tagName: body.tagName! }) },
  });
  if (!release) {
    return NextResponse.json({ error: 'Release not found' }, { status: 404 });
  }

  const tag = await prisma.tag.findFirst({
    where: { repositoryId: rid, name: release.tagName },
    select: { commitSha: true },
  });
  const taggedCommit =
    tag?.commitSha != null
      ? await prisma.commit.findUnique({
          where: { repositoryId_sha: { repositoryId: rid, sha: tag.commitSha } },
          select: { authorDate: true },
        })
      : null;

  // Previous tag by its commit date — bounds the release's commit window.
  const tags = await prisma.tag.findMany({
    where: { repositoryId: rid, name: { not: release.tagName }, commitSha: { not: null } },
    select: { commitSha: true },
  });
  const tagDates = tags.length
    ? await prisma.commit.findMany({
        where: { repositoryId: rid, sha: { in: tags.map((t) => t.commitSha as string) } },
        select: { sha: true, authorDate: true },
      })
    : [];
  const dates = tagDates.map((c) => c.authorDate).sort((a, b) => b.getTime() - a.getTime());
  const prevDate = dates.find((d) => !taggedCommit || d < taggedCommit.authorDate) ?? null;

  const commits = await prisma.commit.findMany({
    where: {
      repositoryId: rid,
      ...(taggedCommit ? { authorDate: { lte: taggedCommit.authorDate, ...(prevDate ? { gt: prevDate } : {}) } } : {}),
    },
    orderBy: { authorDate: 'desc' },
    take: 30,
    select: { sha: true, message: true, authorName: true },
  });

  const result = await generateReleaseStory(rid, repoName, {
    name: release.name,
    tagName: release.tagName,
    releaseDate: release.releaseDate,
    prerelease: release.prerelease,
    commits,
  });

  await recordAIUsage(user.id);

  return NextResponse.json({
    releaseId: release.id,
    tagName: release.tagName,
    story: result.text,
    generatedBy: result.generatedBy,
  });
}
