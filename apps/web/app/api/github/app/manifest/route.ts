// GET /api/github/app/manifest — returns a GitHub App manifest for easy installation.
//
// A manifest is a pre-configured app definition that GitHub can use to create
// a new GitHub App installation with a single click. The user is redirected to
// GitHub to confirm installation, then GitHub redirects back to our callback.
//
// This is the simplest onboarding flow: no OAuth app needed, just the GitHub App.

import { NextResponse } from 'next/server';
import { getGithubConfig } from '@/lib/auth';

export const dynamic = 'force-dynamic';

function getAppConfig() {
  const env = process.env;
  return {
    appId: env.GITHUB_APP_ID,
    appUrl: env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000',
    webhookUrl: `${env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'}/api/webhooks/github`,
    enabled: Boolean(env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY_PATH && env.GITHUB_WEBHOOK_SECRET),
  };
}

export async function GET() {
  const config = getAppConfig();

  if (!config.enabled) {
    return NextResponse.json(
      { error: 'GitHub App not configured. Set GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY_PATH, GITHUB_WEBHOOK_SECRET.' },
      { status: 503 },
    );
  }

  // GitHub App Manifest — see https://docs.github.com/en/apps/creating-github-apps/setting-up-a-github-app/creating-a-github-app-from-a-manifest
  const manifest = {
    name: 'Commit Replay',
    url: config.appUrl,
    hook_attributes: {
      url: config.webhookUrl,
      active: true,
    },
    redirect_url: `${config.appUrl}/github/app/callback`,
    callback_urls: [`${config.appUrl}/api/github/app/callback`],
    setup_url: `${config.appUrl}/settings/github-app`,
    description: 'Turn any GitHub repository into an interactive, replayable story.',
    public: false,
    default_events: [
      'installation',
      'installation_repositories',
      'push',
      'pull_request',
      'release',
    ],
    default_permissions: {
      contents: 'read',
      metadata: 'read',
      pull_requests: 'read',
      issues: 'read',
      commits: 'read',
      deployments: 'read',
      repository_hooks: 'read',
    },
    // Optional: request organization permissions for future org-wide features
    // organization_permissions: { members: 'read' },
  };

  return NextResponse.json(manifest);
}