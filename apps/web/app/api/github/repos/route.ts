// GET /api/github/repos — fetches repositories accessible by the current authenticated user.

import { NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { decryptOrPlaintext } from '@/lib/crypto';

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
        },
      },
    },
  });

  if (!session || session.expires < new Date()) {
    return NextResponse.json({ authenticated: false, repos: [] });
  }

  const account = session.user.accounts[0];
  if (!account || !account.access_token) {
    return NextResponse.json({
      authenticated: true,
      hasGithubToken: false,
      user: {
        name: session.user.name,
        email: session.user.email,
        image: session.user.image,
      },
      repos: [],
    });
  }

  try {
    // Tokens are encrypted at rest; decryptOrPlaintext handles legacy plaintext rows.
    const token = decryptOrPlaintext(account.access_token);
    const res = await fetch('https://api.github.com/user/repos?sort=updated&per_page=30&affiliation=owner,collaborator', {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'CommitReplay-Web',
      },
    });

    if (!res.ok) {
      throw new Error(`GitHub API error: ${res.status}`);
    }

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
    }));

    return NextResponse.json({
      authenticated: true,
      hasGithubToken: true,
      user: {
        name: session.user.name,
        email: session.user.email,
        image: session.user.image,
      },
      repos,
    });
  } catch (err) {
    return NextResponse.json({
      authenticated: true,
      hasGithubToken: true,
      error: err instanceof Error ? err.message : 'Failed to fetch repositories',
      repos: [],
    });
  }
}
