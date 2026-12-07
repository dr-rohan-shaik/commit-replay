// GET /api/github/app/callback — handles GitHub App installation manifest callback.
//
// After the user installs the GitHub App via the manifest flow, GitHub redirects
// here with a `code` parameter. We exchange this for the installation ID and
// store the installation in our database, linking it to the user's organization.
//
// The user must be signed in (have a session cookie) to associate the installation
// with their organization.

import { NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { getGithubConfig } from '@/lib/auth';
import { generateAppJwt } from '@/lib/github-app';

export const dynamic = 'force-dynamic';

function getCookieValue(cookieHeader: string, name: string): string | undefined {
  const match = cookieHeader.match(new RegExp(`${name}=([^;]+)`));
  return match?.[1];
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');

  if (error) {
    return NextResponse.redirect(new URL(`/?github_app_error=${encodeURIComponent(error)}`, request.url));
  }

  if (!code) {
    return NextResponse.redirect(new URL('/?github_app_error=missing_code', request.url));
  }

  // Get the current user's session
  const cookieHeader = request.headers.get('cookie') ?? '';
  const sessionId = getCookieValue(cookieHeader, 'cr_session');
  if (!sessionId) {
    return NextResponse.redirect(new URL('/auth?github_app_error=no_session', request.url));
  }

  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: {
      user: {
        include: {
          memberships: { where: { role: { in: ['OWNER', 'ADMIN'] } }, take: 1, include: { organization: true } },
        },
      },
    },
  });

  if (!session || session.expires < new Date()) {
    return NextResponse.redirect(new URL('/auth?github_app_error=session_expired', request.url));
  }

  const userOrg = session.user.memberships[0]?.organization;
  if (!userOrg) {
    return NextResponse.redirect(new URL('/auth?github_app_error=no_org', request.url));
  }

  try {
    // Exchange the manifest code for installation details
    const config = getGithubConfig();
    const jwt = generateAppJwt();
    const res = await fetch(`https://github.com/login/oauth/access_token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': 'CommitReplay-GitHubApp',
      },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        redirect_uri: `${config.appUrl}/api/github/app/callback`,
      }),
    });

    const data = (await res.json()) as { installation_id?: string; error?: string; error_description?: string };
    if (!data.installation_id) {
      throw new Error(data.error_description ?? data.error ?? 'No installation_id returned');
    }

    const installationId = BigInt(data.installation_id);

    // Fetch installation details to get the account login
    const installRes = await fetch(`https://api.github.com/app/installations/${installationId}`, {
      headers: {
        authorization: `Bearer ${jwt}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'CommitReplay-GitHubApp',
      },
    });
    if (!installRes.ok) throw new Error(`Failed to fetch installation: ${installRes.status}`);
    const installData = (await installRes.json()) as { account: { login: string; id: number }; repositories_url: string };

    // Store the installation linked to the user's organization
    await prisma.gitHubInstallation.upsert({
      where: { id: installationId },
      create: {
        id: installationId,
        accountId: BigInt(installData.account.id),
        organizationId: userOrg.id,
        // accessToken and refreshToken are not used with GitHub App — we generate
        // short-lived installation tokens on demand via the private key
      },
      update: {
        organizationId: userOrg.id,
      },
    });

    // Also fetch and cache accessible repositories for this installation
    const reposRes = await fetch(installData.repositories_url.replace('{/archive_format}{/ref}{/path}{?query}', '?per_page=100'), {
      headers: {
        authorization: `Bearer ${jwt}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'CommitReplay-GitHubApp',
      },
    });
    if (reposRes.ok) {
      const reposData = (await reposRes.json()) as { repositories: Array<{ id: number; full_name: string; name: string; owner: { login: string }; private: boolean; default_branch: string }> };
      for (const r of reposData.repositories) {
        await prisma.repository.upsert({
          where: { githubId: BigInt(r.id) },
          create: {
            githubId: BigInt(r.id),
            name: r.name,
            owner: r.owner.login,
            private: r.private,
            defaultBranch: r.default_branch,
            installationId,
            organizationId: userOrg.id,
          },
          update: {
            name: r.name,
            owner: r.owner.login,
            private: r.private,
            defaultBranch: r.default_branch,
            installationId,
            organizationId: userOrg.id,
          },
        });
      }
    }

    return NextResponse.redirect(new URL('/?github_app=installed', request.url));
  } catch (err) {
    console.error('[github-app-callback] error:', err);
    return NextResponse.redirect(new URL(`/?github_app_error=${encodeURIComponent(err instanceof Error ? err.message : 'unknown')}`, request.url));
  }
}