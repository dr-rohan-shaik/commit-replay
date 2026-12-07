// POST /api/repos — create (or find) a repository and enqueue an indexing job.
//
// Body (JSON): { repo: "owner/repo[@branch] | https://github.com/..." }
//           or { localPath: "<absolute or monorepo-relative git repo path>" }
//
// If the repository already has a PENDING/RUNNING job, that job is returned
// instead of duplicating work; otherwise a fresh job is created and queued.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@commit-replay/database';
import { QueueKeys, type IndexJobPayload } from '@commit-replay/shared';
import { audit, parseGithubRef, resolveLocalGitPath, syntheticGithubId } from '@/lib/workspace';
import { redis } from '@/lib/redis';
import { checkRepositoryLimit, recordUsage } from '@/lib/billing';
import { UsageType } from '@commit-replay/database';
import { getCurrentUser, requireRepoAccessByName } from '@/lib/session';

export const dynamic = 'force-dynamic';

const BodySchema = z
  .object({
    repo: z.string().max(300).optional(),
    localPath: z.string().max(1000).optional(),
    branch: z.string().max(200).optional(),
  })
  .refine((b) => Boolean(b.repo || b.localPath), { message: 'repo or localPath is required' });

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'invalid request' }, { status: 400 });
  }
  const { repo, localPath, branch } = parsed.data;

  // Resolve the source and the repository identity.
  let owner: string;
  let name: string;
  let ref: string | undefined;
  let cloneUrl: string | undefined;
  let local: string | undefined;

  if (repo) {
    const parsedRepo = parseGithubRef(repo);
    if (!parsedRepo) {
      return NextResponse.json(
        { error: 'expected "owner/repo", "owner/repo@branch" or a github.com URL' },
        { status: 400 },
      );
    }
    owner = parsedRepo.owner;
    name = parsedRepo.name;
    ref = branch ?? parsedRepo.ref;
    cloneUrl = `https://github.com/${owner}/${name}.git`;
  } else {
    try {
      local = resolveLocalGitPath(localPath!);
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : 'invalid path' }, { status: 400 });
    }
    const base = local.split(/[\\/]/).pop() ?? 'local-repo';
    owner = 'local';
    name = base;
    ref = branch;
  }

  // Authenticate and authorize
  const user = await getCurrentUser(request.headers);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  if (!user.organizationId) {
    return NextResponse.json({ error: 'No workspace membership' }, { status: 403 });
  }

  // Check if repo already exists and user has access
  const existing = await prisma.repository.findUnique({
    where: { owner_name: { owner, name } },
    select: { id: true, organizationId: true },
  });

  if (existing) {
    // Verify user has access to this repository
    try {
      await requireRepoAccessByName(owner, name, user);
    } catch {
      return NextResponse.json({ error: 'Forbidden: repository belongs to a different organization' }, { status: 403 });
    }

    const live = await prisma.indexingJob.findFirst({
      where: { repositoryId: existing.id, status: { in: ['PENDING', 'RUNNING'] } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true },
    });
    if (live) {
      return NextResponse.json({ repositoryId: existing.id, jobId: live.id, reused: true });
    }
  } else {
    // Billing check: ensure user has quota for a new repository
    const repoLimit = await checkRepositoryLimit(user.id);
    if (!repoLimit.allowed) {
      return NextResponse.json(
        { error: `Repository limit reached (${repoLimit.current}/${repoLimit.limit}). Upgrade your plan to index more.` },
        { status: 403 }
      );
    }
  }

  // Check if we have a GitHub App installation for this org that can access private repos
  let installationId: number | undefined;
  if (cloneUrl) {
    const installation = await prisma.gitHubInstallation.findFirst({
      where: { organizationId: user.organizationId },
      select: { id: true },
    });
    if (installation) {
      installationId = Number(installation.id);
    }
  }

  const repository = await prisma.repository.upsert({
    where: { owner_name: { owner, name } },
    create: {
      githubId: syntheticGithubId(owner, name),
      name,
      owner,
      organizationId: user.organizationId,
      installationId: installationId ? BigInt(installationId) : null,
      // Remember local sources so "retry"/"re-index" works after page reloads.
      ...(local ? { clonePath: local } : {}),
    },
    update: {
      ...(local ? { clonePath: local } : {}),
      ...(installationId ? { installationId: BigInt(installationId) } : {}),
    },
    select: { id: true },
  });

  const job = await prisma.indexingJob.create({
    data: { userId: user.id, repositoryId: repository.id, status: 'PENDING' },
    select: { id: true },
  });

  // Idempotency key: userId + owner/name + ref (so same user re-submitting same repo gets same job)
  const idempotencyKey = `idx:${user.id}:${owner}:${name}:${ref ?? 'default'}`;

  const payload: IndexJobPayload = {
    jobId: job.id,
    repositoryId: repository.id,
    source: cloneUrl
      ? { kind: 'github', cloneUrl, ref, installationId }
      : { kind: 'local', path: local! },
    attempt: 1,
    idempotencyKey,
  };

  // Idempotency check in Redis before enqueueing
  const redisClient = redis();
  const added = await redisClient.sadd('cr:idempotency:index', idempotencyKey);
  if (added === 0) {
    // Job already enqueued for this user/repo/ref - find and return existing
    const existingJob = await prisma.indexingJob.findFirst({
      where: { repositoryId: repository.id, status: { in: ['PENDING', 'RUNNING'] } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true },
    });
    if (existingJob) {
      return NextResponse.json({ repositoryId: repository.id, jobId: existingJob.id, reused: true });
    }
  }

  await redisClient.lpush(QueueKeys.indexJobs, JSON.stringify(payload));

  // Record usage
  await recordUsage(user.id, UsageType.REPO_INDEXED);

  await audit({
    userId: user.id,
    organizationId: user.organizationId ?? undefined,
    action: 'repository.index_requested',
    resourceType: 'Repository',
    resourceId: repository.id,
    metadata: { jobId: job.id, source: payload.source.kind, owner, name, ref: ref ?? null },
    userAgent: request.headers.get('user-agent') ?? undefined,
  });

  return NextResponse.json({ repositoryId: repository.id, jobId: job.id });
}
