/** @license Copyright (c) 2024 Commit Replay Authors */

// Indexing pipeline: source repo → git history → Postgres.
//
//   prepare    resolve/clone the repository
//   history    Git.log (paginated, resumable) + branches + tags
//   commits    persist Commit + ChangedFile rows (checkpointed batches)
//   graph      branch ⇄ commit many-to-many via ancestry
//   chapters   deterministic chapterization + narration
//   finalize   repository head metadata, job completion
//
// Idempotency: Commit rows are uniquely keyed by (repositoryId, sha) for
// fork safety, so re-running a job upserts immutable history without colliding
// across forks. Derived data (branches, tags, chapters) is replaced atomically
// in a single transaction at the end.

import { rmSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { prisma } from '@commit-replay/database';
import { Git, setGitAuthToken } from '@commit-replay/git';
import { chapterize } from '@commit-replay/analysis';
import { generateChapterNarration } from '@commit-replay/ai';
import type { IndexJobPayload, IndexSource } from '@commit-replay/shared';
import { branchCommits, indexBySha } from './reachability.js';
import type { QueueHandle } from './queue.js';
import { getInstallationToken } from './lib/github-app.js';

export interface PipelineResult {
  commits: number;
  chapters: number;
  branches: number;
  tags: number;
  durationMs: number;
}

type Stage = 'prepare' | 'history' | 'commits' | 'graph' | 'chapters' | 'finalize';

const COMMIT_BATCH = 500;
const FILE_BATCH = 1_000;
const LINK_BATCH = 2_000;
const LOG_PAGE_SIZE = 5_000; // commits per Git.log page (for resumable pagination)

export async function runIndexJob(payload: IndexJobPayload, queue: QueueHandle): Promise<PipelineResult> {
  const { jobId, repositoryId, source, attempt = 1 } = payload;
  const startedAt = Date.now();

  let tempDir: string | null = null;
  let lastProgress = 0;

  /**
   * Update job progress in DB (awaited for reliability) and publish to pub/sub (fire-and-forget for UI).
   * DB progress must be reliable; pub/sub is best-effort real-time updates.
   */
  const progress = async (p: number, stage: Stage, checkpoint?: number): Promise<void> => {
    if (p <= lastProgress) return;
    lastProgress = p;
    // Guarded write: never resurrect a job the pipeline already marked
    // COMPLETED or FAILED (out-of-order fire-and-forget writes).
    await prisma.indexingJob.updateMany({
      where: { id: jobId, status: { notIn: ['COMPLETED', 'FAILED'] } },
      data: { progress: p, checkpoint: checkpoint ?? undefined, status: 'RUNNING', error: null },
    });
    // Pub/sub is best-effort for real-time UI; don't block pipeline on it
    fireAndForget(async () => {
      await queue.publish({ type: 'index.progress', jobId, repositoryId, progress: p, stage, checkpoint });
    });
  };

  try {
    // ---- prepare ----------------------------------------------------------
    const repo = await prisma.repository.findUniqueOrThrow({ where: { id: repositoryId } });
    const dir = await resolveSource(source);
    if (source.kind === 'github') tempDir = dir;

    // Set global auth token for subsequent git operations (blobless clone lazy fetches)
    if (source.kind === 'github' && process.env.GITHUB_TOKEN && source.cloneUrl.startsWith('https://')) {
      setGitAuthToken(process.env.GITHUB_TOKEN);
    } else {
      setGitAuthToken(null);
    }

    // Claim the job for this attempt. A retry re-runs after the previous
    // attempt marked the job FAILED; progress() only guards against
    // resurrecting terminal states, so reset it explicitly here.
    await prisma.indexingJob.update({
      where: { id: jobId },
      data: { status: 'RUNNING', error: null },
    }).catch(() => {});

    await progress(5, 'prepare');

    // ---- history (resumable) ---------------------------------------------
    const ref = source.kind === 'github' ? source.ref : undefined;

    // Resume from checkpoint: number of commits already persisted
    const job = await prisma.indexingJob.findUniqueOrThrow({ where: { id: jobId } });
    const checkpoint = job.checkpoint ?? 0;

    // Fetch first page to get total count, then process in pages
    let allCommits: Awaited<ReturnType<typeof Git.log>> = [];
    let page = 0;
    let totalCommits = 0;

    if (checkpoint === 0) {
      // First run: get full history in pages
      for (;;) {
        const pageCommits = await Git.log(dir, { ref, maxCount: LOG_PAGE_SIZE, skip: page * LOG_PAGE_SIZE });
        if (pageCommits.length === 0) break;
        allCommits.push(...pageCommits);
        page++;
        if (pageCommits.length < LOG_PAGE_SIZE) break;
      }
      totalCommits = allCommits.length;

      await prisma.indexingJob.update({
        where: { id: jobId },
        data: { totalCommits, startedAt: new Date() },
      }).catch(() => {});
    } else {
      // Resuming: we already know totalCommits from job
      totalCommits = job.totalCommits ?? 0;
      // We'll fetch only the remaining commits (simplified: re-fetch all, skip checkpoint)
      // For true resumability with large repos, we'd need Git.log with --skip support.
      // This is a pragmatic middle ground: re-fetch all but skip already-processed.
      for (;;) {
        const pageCommits = await Git.log(dir, { ref, maxCount: LOG_PAGE_SIZE, skip: page * LOG_PAGE_SIZE });
        if (pageCommits.length === 0) break;
        allCommits.push(...pageCommits);
        page++;
        if (pageCommits.length < LOG_PAGE_SIZE) break;
      }
    }

    await progress(15, 'history');

    // Also fetch branches/tags (these are cheap and don't need pagination)
    const branches = await Git.branchList(dir);
    const tags = await Git.tagList(dir);
    const bySha = indexBySha(allCommits);

    // ---- commits (batched, checkpointed) ----------------------------------
    await progress(15, 'commits', checkpoint);

    // Skip already-processed commits
    const remainingCommits = allCommits.slice(checkpoint);
    let done = checkpoint;

    for (const batch of chunks(remainingCommits, COMMIT_BATCH)) {
      await prisma.commit.createMany({
        data: batch.map((c) => ({
          sha: c.sha,
          repositoryId,
          authorName: c.authorName,
          authorEmail: c.authorEmail,
          authorDate: c.authorDate,
          committerName: c.committerName,
          committerEmail: c.committerEmail,
          committerDate: c.committerDate,
          message: c.message,
          isMerge: c.parentIds.length >= 2,
          filesChanged: c.files.length,
          insertions: c.files.reduce((s, f) => s + f.additions, 0),
          deletions: c.files.reduce((s, f) => s + f.deletions, 0),
        })),
        skipDuplicates: true,
      });

      const persistedCommits = await prisma.commit.findMany({
        where: { repositoryId, sha: { in: batch.map((c) => c.sha) } },
        select: { id: true, sha: true },
      });
      const commitIdBySha = new Map(persistedCommits.map((c) => [c.sha, c.id]));

      const fileRows = batch.flatMap((c) => {
        const commitId = commitIdBySha.get(c.sha);
        if (!commitId) return [];
        return c.files.map((f) => ({
          commitId,
          repositoryId,
          path: f.path,
          oldPath: f.oldPath ?? null,
          additions: f.additions,
          deletions: f.deletions,
          status: toFileStatus(f.status),
          fileType: toFileType(f.type),
        }));
      });
      for (const fileChunk of chunks(fileRows, FILE_BATCH)) {
        await prisma.changedFile.createMany({ data: fileChunk, skipDuplicates: true });
      }

      done += batch.length;
      const pct = totalCommits > 0 ? Math.min(15 + Math.round((done / totalCommits) * 60), 75) : 75;
      await progress(pct, 'commits', done);
    }
    if (remainingCommits.length === 0 && checkpoint > 0) await progress(75, 'commits', done);

    // ---- derived data: atomic replace in single transaction ---------------
    // Build all derived data in memory, then swap in one transaction.
    // This prevents the "half-indexed" state where a failure loses all derived data.
    await progress(80, 'graph');

    const localBranches = branches.filter((b) => !b.isRemote);
    const defaultBranchName =
      localBranches.find((b) => b.isCurrent)?.name ??
      localBranches[0]?.name ??
      (source.kind === 'github' ? (source.ref ?? 'main') : 'master');

    const reach = branchCommits(localBranches, bySha);

    // Build chapter data + narrations BEFORE opening the DB transaction so
    // external AI gateway calls/retries never hold open a Postgres transaction.
    const releaseShas = new Set(tags.map((t) => t.sha));
    const planned = chapterize(allCommits, { releaseShas });
    const chapterNarrations = await Promise.all(
      planned.map(async (cd) => {
        const narration = await generateChapterNarration(
          repositoryId,
          repo.name,
          cd,
          allCommits,
        );
        return { cd, narration };
      }),
    );

    // Build tag data
    const tagData = tags.map((t) => ({
      repositoryId,
      name: t.name,
      commitSha: t.sha,
    }));

    // Single transaction: delete old + insert new derived data
    await prisma.$transaction(async (tx) => {
      // 1. Delete old derived data. ChangedFile rows are intentionally NOT
      // deleted here: they are inserted checkpoint-incrementally in the
      // commits stage and deduped by the (commitId, path) unique constraint,
      // so wiping them would destroy data on resumed (checkpointed) runs.
      await tx.changeChapter.deleteMany({ where: { repositoryId } });
      await tx.branch.deleteMany({ where: { repositoryId } });
      await tx.tag.deleteMany({ where: { repositoryId } });

      // 2. Insert branches and connect reachable commits in one call per branch
      for (const bd of localBranches) {
        const shas = [...(reach.get(bd.name) ?? [])];
        await tx.branch.create({
          data: {
            repositoryId,
            name: bd.name,
            headSha: bd.sha,
            isDefault: bd.name === defaultBranchName,
            ...(shas.length > 0
              ? {
                  commits: {
                    connect: shas.map((sha) => ({ repositoryId_sha: { repositoryId, sha } })),
                  },
                }
              : {}),
          },
        });
      }

      // 3. Create chapters with narrations, linking their commits directly
      // (chapter ids are only known after create, so link in the same pass —
      // never write a sha into the chapterId FK column)
      for (const { cd, narration } of chapterNarrations) {
        const created = await tx.changeChapter.create({
          data: {
            repositoryId,
            title: cd.title,
            description: cd.description ?? '',
            order: cd.order,
            commitCount: cd.commitCount,
            startSha: cd.startSha,
            endSha: cd.endSha,
            narration: {
              create: { content: narration.text, generatedBy: narration.generatedBy },
            },
          },
          select: { id: true },
        });
        if (cd.commitShas.length > 0) {
          await tx.commit.updateMany({
            where: { repositoryId, sha: { in: cd.commitShas } },
            data: { chapterId: created.id },
          });
        }
      }

      // 4. Insert tags
      if (tagData.length > 0) {
        await tx.tag.createMany({ data: tagData, skipDuplicates: true });
      }
    });

    await progress(95, 'chapters');

    // ---- finalize -----------------------------------------------------------
    const headSha = localBranches.find((b) => b.isCurrent)?.sha ?? localBranches[0]?.sha ?? null;
    await prisma.repository.update({
      where: { id: repositoryId },
      data: {
        headSha,
        defaultBranch: defaultBranchName,
        clonePath: source.kind === 'local' ? dir : null,
        indexedAt: new Date(),
      },
    });

    const durationMs = Date.now() - startedAt;
    await prisma.indexingJob.update({
      where: { id: jobId },
      data: { status: 'COMPLETED', progress: 100, completedAt: new Date(), checkpoint: 0 },
    }).catch(() => {});
    await progress(100, 'finalize');
    await queue.publish({
      type: 'index.complete',
      jobId,
      repositoryId,
      commits: allCommits.length,
      chapters: planned.length,
      branches: localBranches.length,
      tags: tags.length,
      durationMs,
    });

    return {
      commits: allCommits.length,
      chapters: planned.length,
      branches: localBranches.length,
      tags: tags.length,
      durationMs,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[pipeline] indexing failed for repo ${repositoryId} (job ${jobId}, attempt ${attempt}):`, message);
    await prisma.indexingJob
      .update({
        where: { id: jobId },
        data: { status: 'FAILED', error: message.slice(0, 2000), completedAt: new Date() },
      })
      .catch(() => {});
    await queue
      .publish({ type: 'index.failed', jobId, repositoryId, error: message })
      .catch(() => {});
    throw err;
  } finally {
    setGitAuthToken(null);
    if (tempDir) {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup; a leftover temp clone is harmless
      }
    }
  }
}

/** Resolve the working directory for a source, cloning when needed. */
async function resolveSource(source: IndexSource): Promise<string> {
  if (source.kind === 'github') {
    const tmp = Git.createTempClone();

    // For private repos, use GitHub App installation token if available
    let authToken: string | null = null;
    if (source.installationId) {
      try {
        authToken = await getInstallationToken(Number(source.installationId));
      } catch (err) {
        console.warn(`[pipeline] Failed to get installation token for ${source.installationId}:`, err);
        // Fall through to global GITHUB_TOKEN if available
      }
    }
    // Fallback: global token (for public repos or legacy)
    if (!authToken && process.env.GITHUB_TOKEN) {
      authToken = process.env.GITHUB_TOKEN;
    }
    if (authToken) {
      setGitAuthToken(authToken);
    }

    await Git.clone(source.cloneUrl, tmp);
    const ref = source.ref ?? 'HEAD';
    await Git.exec(['checkout', '-q', '-f', ref], { cwd: tmp });
    // Fetch tags and all branches
    await Git.exec(['fetch', '--prune', '--tags', 'origin', '+refs/heads/*:refs/remotes/origin/*'], {
      cwd: tmp,
      timeoutMs: 300_000,
    });
    return tmp;
  }
  const dir = source.path;
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Error(`local source path does not exist: ${dir}`);
  }
  if (!existsSync(join(dir, '.git'))) {
    throw new Error(`not a git repository (missing .git): ${dir}`);
  }
  return dir;
}

function toFileStatus(s: string): 'ADDED' | 'COPIED' | 'MODIFIED' | 'RENAMED' | 'DELETED' {
  switch (s) {
    case 'A':
      return 'ADDED';
    case 'C':
      return 'COPIED';
    case 'D':
      return 'DELETED';
    case 'R':
      return 'RENAMED';
    default:
      return 'MODIFIED';
  }
}

function toFileType(t: string): 'CODE' | 'DOCUMENTATION' | 'CONFIG' | 'TEST' | 'BINARY' | 'OTHER' {
  switch (t) {
    case 'CODE':
      return 'CODE';
    case 'DOC':
      return 'DOCUMENTATION';
    case 'CONFIG':
      return 'CONFIG';
    case 'TEST':
      return 'TEST';
    case 'BINARY':
      return 'BINARY';
    default:
      return 'OTHER';
  }
}

function* chunks<T>(items: readonly T[], size: number): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) {
    yield items.slice(i, i + size);
  }
}

/** Run an async side-effect, logging (never throwing) on failure. */
function fireAndForget(fn: () => Promise<void>): Promise<void> {
  return fn().catch((err) => {
    console.warn('[pipeline] side-effect failed:', err instanceof Error ? err.message : err);
  });
}