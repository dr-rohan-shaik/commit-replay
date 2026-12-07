// POST /api/webhooks/github — handles GitHub App webhooks.
//
// Handles:
//   - installation: app installed/uninstalled
//   - installation_repositories: repositories added/removed from installation
//   - push: new commits pushed (future: trigger re-index)
//   - pull_request: PR events (future: auto-index PRs)
//   - release: new releases (future: auto-generate release stories)

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { loadDotEnv } from '@commit-replay/config';
import { generateAppJwt } from '@/lib/github-app';

loadDotEnv();

const WEBHOOK_SECRET = process.env.GITHUB_WEBHOOK_SECRET;

export const dynamic = 'force-dynamic';

function verifySignature(payload: string, signature: string): boolean {
  if (!WEBHOOK_SECRET) return false; // Dev mode: skip verification if not configured
  const crypto = require('crypto');
  const expected = `sha256=${crypto.createHmac('sha256', WEBHOOK_SECRET).update(payload).digest('hex')}`;
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

export async function POST(request: NextRequest) {
  const signature = request.headers.get('x-hub-signature-256') ?? '';
  const payload = await request.text();

  if (!verifySignature(payload, signature)) {
    console.warn('[github-webhook] Invalid signature');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const event = request.headers.get('x-github-event') ?? '';
  const deliveryId = request.headers.get('x-github-delivery') ?? '';

  // Idempotency: track processed deliveries
  const existing = await prisma.webhookDelivery.findUnique({ where: { deliveryId } });
  if (existing) {
    return NextResponse.json({ ok: true, duplicate: true });
  }

  let eventData: Record<string, unknown>;
  try {
    eventData = JSON.parse(payload);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  try {
    switch (event) {
      case 'installation':
        await handleInstallation(eventData);
        break;
      case 'installation_repositories':
        await handleInstallationRepositories(eventData);
        break;
      case 'push':
        await handlePush(eventData);
        break;
      case 'pull_request':
        await handlePullRequest(eventData);
        break;
      case 'release':
        await handleRelease(eventData);
        break;
      default:
        console.log(`[github-webhook] Unhandled event: ${event}`);
    }

    await prisma.webhookDelivery.create({ data: { deliveryId, event, processed: true } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(`[github-webhook] Error handling ${event}:`, err);
    await prisma.webhookDelivery.create({
      data: { deliveryId, event, processed: false, error: err instanceof Error ? err.message : 'unknown' },
    });
    return NextResponse.json({ error: 'Handler failed' }, { status: 500 });
  }
}

async function handleInstallation(data: Record<string, unknown>) {
  const action = data.action as string;
  const installation = data.installation as { id: number; account: { login: string; id: number } };

  if (action === 'created') {
    // Installation created — we don't know the user's org yet.
    // The user will associate it via the callback flow or we'll link it when they sign in.
    await prisma.gitHubInstallation.upsert({
      where: { id: BigInt(installation.id) },
      create: {
        id: BigInt(installation.id),
        accountId: BigInt(installation.account.id),
        // organizationId will be set when the user links it
      },
      update: {
        accountId: BigInt(installation.account.id),
      },
    });

    // Fetch and cache repositories
    const jwt = generateAppJwt();
    const reposRes = await fetch(`https://api.github.com/app/installations/${installation.id}/repositories?per_page=100`, {
      headers: {
        authorization: `Bearer ${jwt}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'CommitReplay-GitHubApp',
      },
    });
    if (reposRes.ok) {
      const reposData = (await reposRes.json()) as { repositories: Array<{ id: number; full_name: string; name: string; owner: { login: string }; private: boolean; default_branch: string }> };
      // Get the organization linked to this installation
      const installationRecord = await prisma.gitHubInstallation.findUnique({
        where: { id: BigInt(installation.id) },
        select: { organizationId: true },
      });
      const orgId = installationRecord?.organizationId ?? 'default-org'; // fallback, should always exist for real installations
      for (const r of reposData.repositories) {
        await prisma.repository.upsert({
          where: { githubId: BigInt(r.id) },
          create: {
            githubId: BigInt(r.id),
            name: r.name,
            owner: r.owner.login,
            private: r.private,
            defaultBranch: r.default_branch,
            installationId: BigInt(installation.id),
            organizationId: orgId,
          },
          update: {
            name: r.name,
            owner: r.owner.login,
            private: r.private,
            defaultBranch: r.default_branch,
            installationId: BigInt(installation.id),
            organizationId: orgId,
          },
        });
      }
    }
  } else if (action === 'deleted') {
    // App uninstalled — remove installation and unlink repositories
    await prisma.gitHubInstallation.delete({ where: { id: BigInt(installation.id) } }).catch(() => {});
    await prisma.repository.updateMany({
      where: { installationId: BigInt(installation.id) },
      data: { installationId: null },
    });
  }
}

async function handleInstallationRepositories(data: Record<string, unknown>) {
  const action = data.action as string;
  const installationId = BigInt((data.installation as { id: number }).id);
  const repositories = data.repositories_added as Array<{ id: number; full_name: string; name: string; owner: { login: string }; private: boolean; default_branch: string }> ??
    data.repositories_removed as Array<{ id: number; full_name: string; name: string; owner: { login: string }; private: boolean; default_branch: string }> ??
    [];

  // Get the organization linked to this installation
  const installationRecord = await prisma.gitHubInstallation.findUnique({
    where: { id: installationId },
    select: { organizationId: true },
  });
  const orgId = installationRecord?.organizationId ?? 'default-org';

  if (action === 'added') {
    for (const r of repositories) {
      await prisma.repository.upsert({
        where: { githubId: BigInt(r.id) },
        create: {
          githubId: BigInt(r.id),
          name: r.name,
          owner: r.owner.login,
          private: r.private,
          defaultBranch: r.default_branch,
          installationId,
          organizationId: orgId,
        },
        update: {
          name: r.name,
          owner: r.owner.login,
          private: r.private,
          defaultBranch: r.default_branch,
          installationId,
          organizationId: orgId,
        },
      });
    }
  } else if (action === 'removed') {
    for (const r of repositories) {
      await prisma.repository.updateMany({
        where: { githubId: BigInt(r.id), installationId },
        data: { installationId: null },
      });
    }
  }
}

async function handlePush(data: Record<string, unknown>) {
  // Future: trigger incremental re-index on push to default branch
  // const repo = data.repository as { id: number; full_name: string; default_branch: string };
  // const ref = data.ref as string; // e.g., "refs/heads/main"
  // if (ref === `refs/heads/${repo.default_branch}`) { ... }
}

async function handlePullRequest(data: Record<string, unknown>) {
  // Future: auto-index PRs for PR summary generation
}

async function handleRelease(data: Record<string, unknown>) {
  // Future: auto-generate release story on new release
}