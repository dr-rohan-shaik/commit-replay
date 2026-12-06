// Shared plumbing for the AI feature routes.
//
// Every AI route: authenticate → authorize → resolve repository → run the
// feature → report `generatedBy` so the UI can show provenance. AI failures
// never surface as 5xx: the engine degrades to deterministic output.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { getCurrentUser, requireRepoAccess, type AuthenticatedUser } from '@/lib/session';

export interface RepoContext {
  repoId: string;
  repoName: string;
  user: AuthenticatedUser;
}

/** Authenticate + authorize + resolve the repository. Returns a response to short-circuit with, or the context. */
export async function resolveRepo(
  req: NextRequest,
  repoId: string,
): Promise<RepoContext | NextResponse> {
  const user = await getCurrentUser(req.headers);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await requireRepoAccess(repoId, user);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Forbidden';
    const status = msg.includes('not found') ? 404 : 403;
    return NextResponse.json({ error: msg }, { status });
  }

  const repo = await prisma.repository.findUnique({
    where: { id: repoId },
    select: { owner: true, name: true },
  });
  if (!repo) {
    return NextResponse.json({ error: 'Repository not found' }, { status: 404 });
  }

  return { repoId, repoName: `${repo.owner}/${repo.name}`, user };
}

export function isResponse(value: unknown): value is NextResponse {
  return value instanceof NextResponse;
}
