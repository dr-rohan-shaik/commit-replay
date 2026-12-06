// Replay resolution helpers shared by narration and share routes.

import { prisma } from '@commit-replay/database';
import type { Replay } from '@commit-replay/database';

/**
 * Get the repository's replay, creating a DRAFT one if none exists yet.
 * Returns null when the repository itself does not exist.
 */
export async function getOrCreateReplay(
  repositoryId: string,
  ownerUserId: string,
): Promise<Replay | null> {
  const existing = await prisma.replay.findFirst({
    where: { repositoryId },
    orderBy: { createdAt: 'asc' },
  });
  if (existing) return existing;

  const repo = await prisma.repository.findUnique({
    where: { id: repositoryId },
    select: { owner: true, name: true },
  });
  if (!repo) return null;

  return prisma.replay.create({
    data: {
      name: `${repo.owner}/${repo.name}`,
      slug: `${repo.owner}-${repo.name}-${Date.now()}`,
      repositoryId,
      ownerUserId,
      status: 'DRAFT',
    },
  });
}
