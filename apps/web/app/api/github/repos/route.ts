// GET /api/github/repos — fetches repositories accessible by the current authenticated user.

import { NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { decryptOrPlaintext } from '@/lib/crypto';
import { getInstallationRepositories } from '@/lib/github-app';

export const dynamic = 'force-dynamic';

export interface GithubRepoItem {
  id: number;
  fullName: string;
  name: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  updatedAt: string;
  /** Source of the repository listing: 'oauth' or 'app' */
  source: 'oauth' | 'app';
}

export async function GET(request: Request) {
  const cookieHeader = request.headers.get('cookie') ?? '';
  const sessionId = cookieHeader.match(/cr_session=([^;]+)/)?.[1];
  if (!sessionId) {
    return NextResponse.json({ authenticated: false, repos: [] });
  }

  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: {
      user: {
        include: {
          accounts: { where: { provider: 'github' }, take: 1 },
          memberships: { where: { role: { in: ['OWNER', 'ADMIN'] } }, take: 1, include: { organization: true } },
        },
      },
    },
  });

  if (!session || session.expires < new Date()) {
    return NextResponse.json({ authenticated: false, repos: [] });
  }

  const allRepos: GithubRepoItem[] = [];

  // 1. Fetch from user's personal OAuth token
  const account = session.user.accounts[0];
  if (account && account.access_token) {
    try {
      const token = decryptOrPlaintext(account.access_token);
      const res = await fetch('https://api.github.com/user/repos?sort=updated&per_page=30&affiliation=owner,collaborator', {
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'user-agent': 'CommitReplay-Web',
        },
      });

      if (res.ok) {
        const raw = (await res.json()) as Array<{
          id: number;
          full_name: string;
          name: string;
          owner: { login: string };
          private: boolean;
          default_branch: string;
          description: string | null;
          updated_at: string;
        }>;

        const repos: GithubRepoItem[] = raw.map((r) => ({
          id: r.id,
          fullName: r.full_name,
          name: r.name,
          owner: r.owner.login,
          private: r.private,
          defaultBranch: r.default_branch,
          description: r.description,
          updatedAt: r.updated_at,
          source: 'oauth',
        }));
        allRepos.push(...repos);
      }
    } catch (err) {
      console.warn('[github/repos] OAuth fetch failed:', err);
    }
  }

  // 2. Fetch from GitHub App installation (if user's org has one)
  const userOrg = session.user.memberships[0]?.organization;
  if (userOrg) {
    try {
      const installation = await prisma.gitHubInstallation.findFirst({
        where: { organizationId: userOrg.id },
        select: { id: true },
      });
      if (installation) {
        const appRepos = await getInstallationRepositories(Number(installation.id));
        const repos: GithubRepoItem[] = appRepos.map((r) => ({
          id: r.id,
          fullName: r.fullName,
          name: r.name,
          owner: r.owner,
          private: r.private,
          defaultBranch: r.defaultBranch,
          description: null, // Installation API doesn't return description
          updatedAt: new Date().toISOString(),
          source: 'app',
        }));
        allRepos.push(...repos);
      }
    } catch (err) {
      console.warn('[github/repos] App fetch failed:', err);
    }
  }

  // Deduplicate by fullName (app takes precedence for private repos)
  const seen = new Set<string>();
  const deduped = allRepos.filter((r) => {
    if (seen.has(r.fullName)) return false;
    seen.add(r.fullName);
    return true;
  });

  return NextResponse.json({
    authenticated: true,
    hasGithubToken: Boolean(account?.access_token),
    hasAppInstallation: Boolean(userOrg),
    user: {
      name: session.user.name,
      email: session.user.email,
      image: session.user.image,
    },
    repos: deduped,
  });
}
