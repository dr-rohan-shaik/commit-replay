// GitHub OAuth integration client and session helpers
//
// Implements secure OAuth 2.0 authorization code flow with GitHub:
// 1. Initiates sign-in redirect to github.com/login/oauth/authorize
// 2. Handles callback at /api/auth/github/callback: exchanges code for access token,
//    fetches user profile from api.github.com, upserts User + Account + Organization,
//    and issues a secure HttpOnly session cookie.

import { randomBytes } from 'node:crypto';
import { prisma } from '@commit-replay/database';
import { loadDotEnv } from '@commit-replay/config';
import { encrypt, decrypt } from './crypto';

loadDotEnv();

const GITHUB_AUTH_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_USER_URL = 'https://api.github.com/user';
const GITHUB_EMAILS_URL = 'https://api.github.com/user/emails';

export interface GithubUser {
  id: number;
  login: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
}

export function getGithubConfig() {
  // If not configured in environment, fall back to development mock mode or throw
  const env = process.env;
  return {
    clientId: env.GITHUB_CLIENT_ID ?? '',
    clientSecret: env.GITHUB_CLIENT_SECRET ?? '',
    appUrl: env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000',
    enabled: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
  };
}

export function getAuthLoginUrl(redirectPath?: string): { url: string; state: string } {
  const config = getGithubConfig();
  const state = randomBytes(16).toString('hex');
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: `${config.appUrl}/api/auth/github/callback`,
    scope: 'read:user user:email repo',
    state,
  });
  return {
    url: `${GITHUB_AUTH_URL}?${params.toString()}`,
    state,
  };
}

export async function exchangeCodeForToken(code: string): Promise<string> {
  const config = getGithubConfig();
  const res = await fetch(GITHUB_TOKEN_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'json',
      'user-agent': 'CommitReplay-Auth',
    },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: `${config.appUrl}/api/auth/github/callback`,
    }),
  });

  const data = (await res.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!data.access_token) {
    throw new Error(data.error_description ?? data.error ?? 'Failed to exchange GitHub authorization code');
  }
  return data.access_token;
}

export async function fetchGithubUserProfile(accessToken: string): Promise<GithubUser> {
  const res = await fetch(GITHUB_USER_URL, {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'CommitReplay-Auth',
    },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch GitHub user profile (${res.status})`);
  }
  const user = (await res.json()) as GithubUser;

  // If email is private on GitHub, fetch primary verified email from /user/emails
  if (!user.email) {
    try {
      const emailRes = await fetch(GITHUB_EMAILS_URL, {
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: 'application/vnd.github+json',
          'user-agent': 'CommitReplay-Auth',
        },
      });
      if (emailRes.ok) {
        const emails = (await emailRes.json()) as Array<{ email: string; primary: boolean; verified: boolean }>;
        const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
        if (primary) user.email = primary.email;
      }
    } catch {
      // ignore email fetch failure
    }
  }

  if (!user.email) {
    user.email = `${user.login}@users.noreply.github.com`;
  }

  return user;
}

/**
 * Upserts User, GitHub Account, and default Personal Organization upon successful OAuth.
 * Issues a persistent database session.
 */
export async function authenticateGithubUser(ghUser: GithubUser, accessToken: string): Promise<{ userId: string; sessionId: string }> {
  const email = ghUser.email!;
  const name = ghUser.name ?? ghUser.login;
  const avatar = ghUser.avatar_url;
  const providerAccountId = String(ghUser.id);

  // 1. Upsert user
  const user = await prisma.user.upsert({
    where: { email },
    create: {
      email,
      name,
      image: avatar,
    },
    update: {
      name: name ?? undefined,
      image: avatar ?? undefined,
    },
    select: { id: true },
  });

  // 2. Upsert OAuth Account link (encrypt access token at rest)
  const encryptedToken = encrypt(accessToken);
  await prisma.account.upsert({
    where: {
      provider_providerAccountId: {
        provider: 'github',
        providerAccountId,
      },
    },
    create: {
      userId: user.id,
      type: 'oauth',
      provider: 'github',
      providerAccountId,
      access_token: encryptedToken,
      scope: 'read:user user:email repo',
      token_type: 'bearer',
    },
    update: {
      access_token: encryptedToken,
    },
  });

  // 3. Ensure default Personal Organization exists
  const orgSlug = ghUser.login.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  await prisma.organization.upsert({
    where: { slug: orgSlug },
    create: {
      name: `${name}'s Workspace`,
      slug: orgSlug,
      ownerId: user.id,
      members: {
        create: {
          userId: user.id,
          role: 'OWNER',
        },
      },
    },
    update: {},
  });

  // 4. Create database session (expires in 30 days)
  const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      expires,
    },
    select: { id: true },
  });

  return { userId: user.id, sessionId: session.id };
}

export async function getCurrentUser(sessionId?: string): Promise<{ id: string; email: string; name: string | null; image: string | null } | null> {
  if (!sessionId) return null;
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: { user: { select: { id: true, email: true, name: true, image: true } } },
  });
  if (!session || session.expires < new Date()) {
    if (session) await prisma.session.delete({ where: { id: sessionId } }).catch(() => {});
    return null;
  }
  return session.user;
}
