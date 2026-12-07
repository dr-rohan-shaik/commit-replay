// GitHub App client — generates installation tokens for private repo access.
//
// Uses the GitHub App's private key to sign JWTs, then exchanges them for
// installation-scoped access tokens. Tokens are cached per-installation with
// a TTL slightly shorter than GitHub's 1-hour expiry.

import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { prisma } from '@commit-replay/database';
import { loadDotEnv } from '@commit-replay/config';

loadDotEnv();

const GITHUB_API = 'https://api.github.com';
const JWT_TTL_SECONDS = 600; // 10 min (GitHub requires < 10 min)
const TOKEN_TTL_SECONDS = 3300; // 55 min (GitHub tokens expire in 1 hour)

interface CachedToken {
  token: string;
  expiresAt: number;
}

const tokenCache = new Map<number, CachedToken>();

/** Load and parse the GitHub App private key from file (lazy). */
let _privateKey: KeyObject | null = null;
function loadPrivateKey(): KeyObject {
  if (_privateKey) return _privateKey;
  const keyPath = process.env.GITHUB_APP_PRIVATE_KEY_PATH;
  if (!keyPath) {
    throw new Error('GITHUB_APP_PRIVATE_KEY_PATH not set');
  }
  const fs = require('fs');
  const keyContent = fs.readFileSync(keyPath, 'utf8');
  _privateKey = createPrivateKey({ key: keyContent, format: 'pem', type: 'pkcs8' });
  return _privateKey;
}
const APP_ID = process.env.GITHUB_APP_ID ? BigInt(process.env.GITHUB_APP_ID) : null;

/** Generate a GitHub App JWT (valid for 10 min). */
export function generateAppJwt(): string {
  if (!APP_ID) throw new Error('GITHUB_APP_ID not set');
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iat: now - 60, // issued 60s ago to account for clock skew
    exp: now + JWT_TTL_SECONDS,
    iss: APP_ID,
  };
  const header = { alg: 'RS256', typ: 'JWT' };
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const privateKey = process.env.GITHUB_APP_PRIVATE_KEY_PATH ? loadPrivateKey() : null;
  if (!privateKey) throw new Error('GITHUB_APP_PRIVATE_KEY_PATH not set');
  const signature = sign('sha256', Buffer.from(signingInput), privateKey);
  const encodedSignature = signature.toString('base64url');
  return `${signingInput}.${encodedSignature}`;
}

/** Exchange the App JWT for an installation access token. */
async function fetchInstallationToken(installationId: number): Promise<string> {
  const jwt = generateAppJwt();
  const res = await fetch(`${GITHUB_API}/app/installations/${installationId}/access_tokens`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${jwt}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'CommitReplay-GitHubApp',
    },
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Failed to create installation token: ${res.status} ${err}`);
  }
  const data = (await res.json()) as { token: string; expires_at: string };
  return data.token;
}

/**
 * Get a valid installation access token, using cache if available.
 * Returns the token string, or throws if the installation doesn't exist/access denied.
 */
export async function getInstallationToken(installationId: number): Promise<string> {
  const cached = tokenCache.get(installationId);
  const now = Date.now();
  if (cached && cached.expiresAt > now + 30_000) { // 30s buffer
    return cached.token;
  }
  const token = await fetchInstallationToken(installationId);
  tokenCache.set(installationId, { token, expiresAt: now + TOKEN_TTL_SECONDS * 1000 });
  return token;
}

/** Get the installation ID for a given repository (owner/repo). */
export async function getInstallationForRepo(owner: string, repo: string): Promise<number | null> {
  const installation = await prisma.gitHubInstallation.findFirst({
    where: {
      organization: {
        repositories: {
          some: { owner, name: repo },
        },
      },
    },
    select: { id: true },
  });
  return installation ? Number(installation.id) : null;
}

/** Get the installation ID for an organization (by GitHub org login). */
export async function getInstallationForOrg(orgLogin: string): Promise<number | null> {
  const installation = await prisma.gitHubInstallation.findFirst({
    where: { organizationId: orgLogin },
    select: { id: true },
  });
  return installation ? Number(installation.id) : null;
}

/** Get all installations for the current app (used for debugging/admin). */
export async function listAppInstallations(): Promise<Array<{ id: number; accountLogin: string; repos: string[] }>> {
  const jwt = generateAppJwt();
  const res = await fetch(`${GITHUB_API}/app/installations`, {
    headers: {
      authorization: `Bearer ${jwt}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'CommitReplay-GitHubApp',
    },
  });
  if (!res.ok) throw new Error(`Failed to list installations: ${res.status}`);
  const data = (await res.json()) as Array<{ id: number; account: { login: string }; repositories_url: string }>;
  return data.map((i) => ({ id: i.id, accountLogin: i.account.login, repos: [] }));
}

/** Fetch repositories accessible to a specific installation. */
export async function getInstallationRepositories(installationId: number): Promise<Array<{ id: number; fullName: string; name: string; owner: string; private: boolean; defaultBranch: string }>> {
  const token = await getInstallationToken(installationId);
  const res = await fetch(`${GITHUB_API}/installation/repositories?per_page=100`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'CommitReplay-GitHubApp',
    },
  });
  if (!res.ok) throw new Error(`Failed to fetch installation repos: ${res.status}`);
  const data = (await res.json()) as { repositories: Array<{ id: number; full_name: string; name: string; owner: { login: string }; private: boolean; default_branch: string }> };
  return data.repositories.map((r) => ({
    id: r.id,
    fullName: r.full_name,
    name: r.name,
    owner: r.owner.login,
    private: r.private,
    defaultBranch: r.default_branch,
  }));
}