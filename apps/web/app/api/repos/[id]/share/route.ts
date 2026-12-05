import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = await req.json();
  const { chapterId } = body;

  // Get user from session cookie (same pattern as other routes)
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

  const repo = await prisma.repository.findUnique({
    where: { id },
    include: { replays: true },
  });

  if (!repo) {
    return NextResponse.json({ error: 'Repository not found' }, { status: 404 });
  }

  // Get or create a Replay for this repository
  let replay = repo.replays[0];
  if (!replay) {
    replay = await prisma.replay.create({
      data: {
        name: `${repo.owner}/${repo.name}`,
        slug: `${repo.owner}-${repo.name}-${Date.now()}`,
        repositoryId: repo.id,
        ownerUserId: userId,
        visibility: 'PUBLIC', // Auto-publish for sharing
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
  }

  // Create a publication for the specific chapter or whole replay
  const publication = await prisma.replayPublication.create({
    data: {
      replayId: replay.id,
      url: crypto.randomUUID().replace(/-/g, '').slice(0, 16),
    },
  });

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  return NextResponse.json({
    shareUrl: `${baseUrl}/share/${publication.url}`,
    publicationId: publication.id,
  });
}