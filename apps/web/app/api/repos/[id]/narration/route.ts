import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { getCurrentUser, requireRepoAccess } from '@/lib/session';
import { getOrCreateReplay } from '@/lib/replay';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: repoId } = await context.params;

  const user = await getCurrentUser(req.headers);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Verify user has access to this repository
  try {
    await requireRepoAccess(repoId, user);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Forbidden';
    const status = msg.includes('not found') ? 404 : 403;
    return NextResponse.json({ error: msg }, { status });
  }

  const body = await req.json();
  const { chapterId, content } = body;

  if (!chapterId || content === undefined) {
    return NextResponse.json({ error: 'chapterId and content are required' }, { status: 400 });
  }

  // Verify chapter belongs to this repository
  const chapter = await prisma.changeChapter.findUnique({
    where: { id: chapterId },
    select: { id: true, repositoryId: true, title: true },
  });

  if (!chapter || chapter.repositoryId !== repoId) {
    return NextResponse.json({ error: 'Chapter not found' }, { status: 404 });
  }

  // Update or create narration
  const narration = await prisma.chapterNarration.upsert({
    where: { chapterId },
    create: {
      chapterId,
      content,
      generatedBy: 'USER_EDIT',
    },
    update: {
      content,
      generatedBy: 'USER_EDIT',
    },
  });

  // Resolve the replay for version history
  const replay = await getOrCreateReplay(repoId, user.id);
  if (!replay) {
    return NextResponse.json({ error: 'Repository not found' }, { status: 404 });
  }

  // Create a new version of the replay with the edit
  await prisma.replayVersion.create({
    data: {
      replayId: replay.id,
      version: replay.version + 1,
      name: `Edit: ${chapter.title}`,
      chapterIds: [chapterId],
      narrationEdits: { [chapterId]: content },
    },
  });

  await prisma.replay.update({
    where: { id: replay.id },
    data: { version: { increment: 1 } },
  });

  return NextResponse.json({ narration });
}