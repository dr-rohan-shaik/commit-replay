// Integration test: full indexing pipeline against real Postgres + Redis,
// using the sandbox fixture repository as the source.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadDotEnv } from '@commit-replay/config';
loadDotEnv();

const { prisma } = await import('@commit-replay/database');
const { runIndexJob } = await import('../dist/pipeline.js');
const { createQueue } = await import('../dist/queue.js');
const { QueueKeys } = await import('@commit-replay/shared');
import type { QueueHandle } from '../dist/queue.js';
import type { IndexEvent, IndexJobPayload, IndexProgressEvent } from '@commit-replay/shared';
import Redis from 'ioredis';
import { resolve } from 'node:path';

const FIXTURE = resolve(import.meta.dirname, '../../../fixtures/sandbox');

// Unique per run, so an interrupted previous run can never collide.
const STAMP = Date.now();
const OWNER = `worker-test-${STAMP}`;

let userId: string;
let orgId: string;
let repositoryId: string;
let jobId: string;
const events: IndexEvent[] = [];

const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
const queue = createQueue(redis);

// Recording stub — no real queue interaction during the pipeline test.
const recordingQueue: QueueHandle = {
  enqueue: async () => true,
  take: async () => null,
  ack: async () => {},
  requeue: async () => false,
  publish: async (event: IndexEvent) => {
    events.push(event);
  },
  depth: async () => 0,
  recoverOrphans: async () => 0,
  close: async () => {},
};

before(async () => {
  // Self-healing: sweep leftovers from any earlier run of this suite
  // (e.g. a run killed before its after-hook could clean up). Order matters:
  // Repository→Organization and Organization→owner User are RESTRICT.
  // Prefix is 'worker-test' (no dash) to also catch very old leftovers.
  await prisma.repository.deleteMany({ where: { owner: { startsWith: 'worker-test' } } });
  await prisma.organization.deleteMany({ where: { slug: { startsWith: 'worker-test' } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: 'worker-test' } } });

  const user = await prisma.user.create({
    data: { email: `${OWNER}@example.com`, name: 'Worker Test' },
  });
  userId = user.id;
  const org = await prisma.organization.create({
    data: { name: 'Worker Test Org', slug: OWNER, ownerId: user.id },
  });
  orgId = org.id;
  const repo = await prisma.repository.create({
    data: { githubId: BigInt(STAMP), name: 'sandbox', owner: OWNER, organizationId: org.id },
  });
  repositoryId = repo.id;
  const job = await prisma.indexingJob.create({
    data: { userId: user.id, repositoryId: repo.id, status: 'PENDING' },
  });
  jobId = job.id;
});

after(async () => {
  // RESTRICT order: repository (cascades commits/chapters/branches/tags/files)
  // → organization → user (cascades indexing jobs).
  await prisma.repository.delete({ where: { id: repositoryId } }).catch(() => {});
  await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
  await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  await queue.close();
  await prisma.$disconnect();
});

test('pipeline indexes the fixture end-to-end', async () => {
  const payload: IndexJobPayload = { jobId, repositoryId, source: { kind: 'local', path: FIXTURE }, attempt: 1 };
  const result = await runIndexJob(payload, recordingQueue as never);

  // Fixture: 7 commits (foundation, auth, entry, ui, styling, merge, format).
  assert.equal(result.commits, 7);
  assert.equal(result.branches, 2);
  assert.equal(result.tags, 1);
  assert.equal(result.chapters, 2); // merge closes chapter 1; format is chapter 2
  assert.ok(result.durationMs >= 0);

  // Commits persisted with chapter linkage.
  const commits = await prisma.commit.findMany({ where: { repositoryId }, include: { chapter: true } });
  assert.equal(commits.length, 7);
  assert.ok(commits.every((c) => c.chapter !== null), 'every commit must belong to a chapter');
  const merge = commits.find((c) => c.isMerge);
  assert.ok(merge, 'merge commit detected');

  // Chapters ordered, narrated, covering all commits exactly once.
  const chapters = await prisma.changeChapter.findMany({
    where: { repositoryId },
    orderBy: { order: 'asc' },
    include: { narration: true },
  });
  assert.equal(chapters.length, 2);
  assert.deepEqual(chapters.map((c) => c.order), [0, 1]);
  assert.equal(chapters.reduce((s, c) => s + c.commitCount, 0), 7);
  assert.ok(chapters.every((c) => (c.narration?.content?.length ?? 0) > 20), 'narration present');

  // Branch ⇄ commit many-to-many via ancestry.
  const master = await prisma.branch.findFirstOrThrow({ where: { repositoryId, name: 'master' }, include: { commits: true } });
  const feature = await prisma.branch.findFirstOrThrow({ where: { repositoryId, name: 'feature/new-ui' }, include: { commits: true } });
  assert.equal(master.commits.length, 7);
  assert.equal(feature.commits.length, 5);
  assert.equal(master.isDefault, true);

  // Changed files persisted.
  const files = await prisma.changedFile.findMany({ where: { repositoryId } });
  assert.ok(files.length >= 7, 'fixture touches 7+ files');
  const commitsWithFiles = await prisma.commit.findMany({ where: { repositoryId } });
  const expected = commitsWithFiles.reduce((s, c) => s + c.filesChanged, 0);
  assert.equal(files.length, expected, 'ChangedFile count matches commit.filesChanged sum');

  // Tag persisted — the fixture tags the release point at HEAD.
  const tag = await prisma.tag.findFirstOrThrow({ where: { repositoryId } });
  assert.equal(tag.name, 'v1.0.0');
  const repo = await prisma.repository.findUniqueOrThrow({ where: { id: repositoryId } });
  assert.equal(tag.commitSha, repo.headSha);

  // Repository finalized.
  assert.equal(repo.defaultBranch, 'master');
  assert.ok(repo.headSha);
  assert.ok(repo.indexedAt);

  // Job completed.
  const job = await prisma.indexingJob.findUniqueOrThrow({ where: { id: jobId } });
  assert.equal(job.status, 'COMPLETED');
  assert.equal(job.totalCommits, 7);
  assert.equal(job.progress, 100);

  // Events emitted.
  const completes = events.filter((e) => e.type === 'index.complete');
  assert.equal(completes.length, 1);
  const progresses = events.filter((e): e is IndexProgressEvent => e.type === 'index.progress');
  assert.ok(progresses.some((e) => e.stage === 'chapters'));
});

test('pipeline is idempotent on re-run', async () => {
  events.length = 0;
  const payload: IndexJobPayload = { jobId, repositoryId, source: { kind: 'local', path: FIXTURE }, attempt: 1 };
  await runIndexJob(payload, recordingQueue as never);

  assert.equal(await prisma.commit.count({ where: { repositoryId } }), 7);
  assert.equal(await prisma.changedFile.count({ where: { repositoryId } }), 8);
  assert.equal(await prisma.changeChapter.count({ where: { repositoryId } }), 2);
  assert.equal(await prisma.branch.count({ where: { repositoryId } }), 2);
  assert.equal(await prisma.tag.count({ where: { repositoryId } }), 1);
  assert.equal(events.filter((e) => e.type === 'index.complete').length, 1);
});

test('queue round-trips payloads through Redis', async () => {
  // Drain leftovers from any previous run so depth assertions are exact.
  await redis.del(QueueKeys.indexJobs, QueueKeys.indexProcessing);

  const payload: IndexJobPayload = {
    jobId: 'q-test-job',
    repositoryId: 'q-test-repo',
    source: { kind: 'local', path: FIXTURE },
    attempt: 1,
  };

  await queue.enqueue(payload);
  assert.equal(await queue.depth(), 1);

  const got = await queue.take(AbortSignal.timeout(3_000));
  assert.ok(got, 'job must be deliverable');
  assert.deepEqual(got, payload);

  await queue.ack(got);
  assert.equal(await queue.depth(), 0);
  assert.equal(await redis.llen(QueueKeys.indexProcessing), 0, 'processing list emptied on ack');
});
