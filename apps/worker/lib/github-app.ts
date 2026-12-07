// GitHub App token generation for the worker.
// Mirrors apps/web/lib/github-app.ts but without Next.js dependencies.

import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';

const GITHUB_API = 'https://api.github.com';
const JWT_TTL_SECONDS = 600; // 10 min
const TOKEN_TTL_SECONDS = 3300; // 55 min

interface CachedToken {
  token: string;
  expiresAt: number;
}

const tokenCache = new Map<number, CachedToken>();

let _privateKey: KeyObject | null = null;
let _appId: bigint | null = null;

function loadPrivateKey(): KeyObject {
  if (_privateKey) return _privateKey;
  const keyPath = process.env.GITHUB_APP_PRIVATE_KEY_PATH;
  if (!keyPath) {
    throw new Error('GITHUB_APP_PRIVATE_KEY_PATH not set');
  }
  const keyContent = readFileSync(keyPath, 'utf8');
  _privateKey = createPrivateKey({ key: keyContent, format: 'pem', type: 'pkcs8' });
  return _privateKey;
}

function getAppId(): bigint {
  if (_appId) return _appId;
  const appId = process.env.GITHUB_APP_ID;
  if (!appId) throw new Error('GITHUB_APP_ID not set');
  _appId = BigInt(appId);
  return _appId;
}

/** Generate a GitHub App JWT (valid for 10 min). */
function generateAppJwt(): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iat: now - 60,
    exp: now + JWT_TTL_SECONDS,
    iss: getAppId(),
  };
  const header = { alg: 'RS256', typ: 'JWT' };
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = sign('sha256', Buffer.from(signingInput), loadPrivateKey());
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
      'user-agent': 'CommitReplay-Worker',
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