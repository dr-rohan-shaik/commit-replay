// Server-side session & authorization helpers
//
// Single source of truth for extracting and validating the current user
// from the request cookie. All API routes and server components should
// use these instead of ad-hoc cookie parsing.

import { prisma } from '@commit-replay/database';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  organizationId: string | null;
}

const SESSION_COOKIE = 'cr_session';

/** Extract session ID from request headers. */
export function getSessionId(headers: Headers): string | null {
  const cookieHeader = headers.get('cookie') ?? '';
  const match = cookieHeader.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`));
  return match?.[1] ?? null;
}

/** Validate session and return user + org, or null if invalid/expired. */
export async function getSessionUser(sessionId: string): Promise<AuthenticatedUser | null> {
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          image: true,
          memberships: { take: 1, select: { organizationId: true } },
        },
      },
    },
  });

  if (!session || session.expires < new Date()) {
    if (session) {
      await prisma.session.delete({ where: { id: sessionId } }).catch(() => {});
    }
    return null;
  }

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    image: session.user.image,
    organizationId: session.user.memberships[0]?.organizationId ?? null,
  };
}

/** Get the current authenticated user, or null when not signed in. */
export async function getCurrentUser(headers: Headers): Promise<AuthenticatedUser | null> {
  const sessionId = getSessionId(headers);
  if (!sessionId) return null;
  return getSessionUser(sessionId);
}

/** Verify the current user has access to a repository. */
export async function requireRepoAccess(
  repoId: string,
  user: AuthenticatedUser
): Promise<{ id: string; organizationId: string }> {
  const repo = await prisma.repository.findUnique({
    where: { id: repoId },
    select: { id: true, organizationId: true },
  });

  if (!repo) {
    throw new Error('Repository not found');
  }

  // Users must belong to the repository's organization
  if (!user.organizationId || repo.organizationId !== user.organizationId) {
    throw new Error('Forbidden: repository belongs to a different organization');
  }

  return repo;
}

/** Verify the current user has access to a repository by owner/name. */
export async function requireRepoAccessByName(
  owner: string,
  name: string,
  user: AuthenticatedUser
): Promise<{ id: string; organizationId: string }> {
  const repo = await prisma.repository.findUnique({
    where: { owner_name: { owner, name } },
    select: { id: true, organizationId: true },
  });

  if (!repo) {
    throw new Error('Repository not found');
  }

  if (!user.organizationId || repo.organizationId !== user.organizationId) {
    throw new Error('Forbidden: repository belongs to a different organization');
  }

  return repo;
}