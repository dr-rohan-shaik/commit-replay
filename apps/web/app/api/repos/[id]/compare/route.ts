import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { Git } from '@commit-replay/git';
import { getCurrentUser, requireRepoAccess } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const { searchParams } = new URL(req.url);
  const from = searchParams.get('from');
  const to = searchParams.get('to');

  if (!from || !to) {
    return NextResponse.json(
      { error: 'Both "from" and "to" parameters are required' },
      { status: 400 }
    );
  }

  // Get authenticated user
  const user = await getCurrentUser(req.headers);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Verify user has access to this repository
  try {
    await requireRepoAccess(id, user);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Forbidden';
    const status = msg.includes('not found') ? 404 : 403;
    return NextResponse.json({ error: msg }, { status });
  }

  const repo = await prisma.repository.findUnique({
    where: { id },
    select: { clonePath: true, owner: true, name: true, githubId: true },
  });

  if (!repo?.clonePath) {
    return NextResponse.json(
      { error: 'Repository not indexed or clone path missing' },
      { status: 404 }
    );
  }

  try {
    // Validate both refs exist
    const [fromSha, toSha] = await Promise.all([
      Git.revParse(repo.clonePath, from),
      Git.revParse(repo.clonePath, to),
    ]);

    const diff = await Git.diff(repo.clonePath, fromSha, toSha);

    // Get commit info for both refs (scoped to this repository)
    const [fromCommit, toCommit] = await Promise.all([
      prisma.commit.findUnique({
        where: { repositoryId_sha: { repositoryId: id, sha: fromSha } },
        include: { changedFiles: true },
      }),
      prisma.commit.findUnique({
        where: { repositoryId_sha: { repositoryId: id, sha: toSha } },
        include: { changedFiles: true },
      }),
    ]);

    return NextResponse.json({
      from: { sha: fromSha, ...(fromCommit ? { message: fromCommit.message, authorDate: fromCommit.authorDate, authorName: fromCommit.authorName } : {}) },
      to: { sha: toSha, ...(toCommit ? { message: toCommit.message, authorDate: toCommit.authorDate, authorName: toCommit.authorName } : {}) },
      diff,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Comparison failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}