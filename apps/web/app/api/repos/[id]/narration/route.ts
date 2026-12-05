import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const sessionCookie = req.headers.get('cookie')?.match(/cr_session=([^;]+)/)?.[1];
  let userId: string | null = null;
  
  if (sessionCookie) {
    const session = await prisma.session.findUnique({
      where: { id: sessionCookie },
      select: { userId: true, expires: true },
    });
    if (session && session.expires > new Date()) {
      userId = session.userId;
    }
  }

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json();
  const { chapterId, content } = body;

  if (!chapterId || content === undefined) {
    return NextResponse.json({ error: 'chapterId and content are required' }, { status: 400 });
  }

  // Verify user owns/has access to the repo
  const chapter = await prisma.changeChapter.findUnique({
    where: { id: chapterId },
    include: { repository: { include: { replays: true } } },
  });

  if (!chapter) {
    return NextResponse.json({ error: 'Chapter not found' }, { status: 404 });
  }

  // Check if user owns a replay for this repo
  const replay = chapter.repository.replays.find(r => r.ownerUserId === userId);
  if (!replay) {
    return NextResponse.json({ error: 'Not authorized to edit this chapter' }, { status: 403 });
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