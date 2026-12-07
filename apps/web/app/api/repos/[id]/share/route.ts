import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { getCurrentUser, requireRepoAccess } from '@/lib/session';
import { checkFeatureAccess } from '@/lib/billing';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = await req.json();
  const { chapterId } = body;

  // Get authenticated user
  const user = await getCurrentUser(req.headers);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const canShare = await checkFeatureAccess(user.id, 'shareLinks');
  if (!canShare) {
    return NextResponse.json(
      { error: 'Shareable replay links require a Pro or Max plan. Upgrade to unlock sharing.' },
      { status: 403 },
    );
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
        ownerUserId: user.id,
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