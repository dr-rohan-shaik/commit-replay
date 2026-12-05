/** @license Copyright (c) 2024 Commit Replay Authors */

// Indexing pipeline: source repo → git history → Postgres.
//
//   prepare    resolve/clone the repository
//   history    Git.log + branches + tags
//   commits    persist Commit + ChangedFile rows (checkpointed batches)
//   graph      branch ⇄ commit many-to-many via ancestry
//   chapters   deterministic chapterization + narration
//   finalize   repository head metadata, job completion
//
// Idempotency: Commit rows are keyed by SHA (primary key = SHA), so re-running
// a job upserts immutable history; derived data (files, branches, tags,
// chapters) is replaced wholesale.

import { rmSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { prisma } from '@commit-replay/database';
import { Git } from '@commit-replay/git';
import { chapterize, narrate } from '@commit-replay/analysis';
import type { IndexJobPayload, IndexSource } from '@commit-replay/shared';
import { branchCommits, indexBySha } from './reachability.ts';
import { generateNarration } from './ai.ts';
import type { QueueHandle } from './queue.ts';

export interface PipelineResult {
  commits: number;
  chapters: number;
  branches: number;
  tags: number;
  durationMs: number;
}

type Stage = 'prepare' | 'history' | 'commits' | 'graph' | 'chapters' | 'finalize';

// Safety cap for the first milestone; incremental indexing with resume
// checkpoints is follow-up work.
const MAX_COMMITS = 10_000;

const COMMIT_BATCH = 500;
const FILE_BATCH = 1_000;
// Prisma relation writes are individual statements; keep batches modest.
const LINK_BATCH = 2_000;

export async function runIndexJob(payload: IndexJobPayload, queue: QueueHandle): Promise<PipelineResult> {
  const { jobId, repositoryId, source } = payload;
  const startedAt = Date.now();

  let tempDir: string | null = null;
  let lastProgress = 0;

  const progress = (p: number, stage: Stage, checkpoint?: number) =>
    fireAndForget(async () => {
      if (p <= lastProgress) return;
      lastProgress = p;
      await prisma.indexingJob.update({
        where: { id: jobId },
        data: { progress: p, checkpoint: checkpoint ?? undefined },
      });
      await queue.publish({ type: 'index.progress', jobId, repositoryId, progress: p, stage, checkpoint });
    });

  try {
    // ---- prepare ----------------------------------------------------------
    const repo = await prisma.repository.findUniqueOrThrow({ where: { id: repositoryId } });
    const dir = await resolveSource(source);
    if (source.kind === 'github') tempDir = dir;
    await progress(5, 'prepare');

    // ---- history ----------------------------------------------------------
    const ref = source.kind === 'github' ? source.ref : undefined;
    const commits = await Git.log(dir, { ref, maxCount: MAX_COMMITS });
    const branches = await Git.branchList(dir);
    const tags = await Git.tagList(dir);
    const bySha = indexBySha(commits);

    await prisma.indexingJob.update({
      where: { id: jobId },
      data: { totalCommits: commits.length, startedAt: new Date() },
    }).catch(() => {});
    await progress(15, 'history');

    // ---- commits ----------------------------------------------------------
    await prisma.changedFile.deleteMany({ where: { repositoryId } });

    let done = 0;
    for (const batch of chunks(commits, COMMIT_BATCH)) {
      await prisma.commit.createMany({
        data: batch.map((c) => ({
          // Primary key = SHA: inserts are idempotent, and branch/chapter
          // linkage below can reference commits without a second query.
          id: c.sha,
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

      const fileRows = batch.flatMap((c) =>
        c.files.map((f) => ({
          commitId: c.sha,
          repositoryId,
          path: f.path,
          oldPath: f.oldPath ?? null,
          additions: f.additions,
          deletions: f.deletions,
          status: toFileStatus(f.status),
          fileType: toFileType(f.type),
        })),
      );
      for (const fileChunk of chunks(fileRows, FILE_BATCH)) {
        await prisma.changedFile.createMany({ data: fileChunk, skipDuplicates: true });
      }

      done += batch.length;
      await progress(Math.min(15 + Math.round((done / commits.length) * 60), 75), 'commits', done);
    }
    if (commits.length === 0) await progress(75, 'commits', 0);

    // ---- graph (branch ⇄ commit) -------------------------------------------
    await prisma.branch.deleteMany({ where: { repositoryId } });

    const localBranches = branches.filter((b) => !b.isRemote);
    const defaultBranchName =
      localBranches.find((b) => b.isCurrent)?.name ??
      localBranches[0]?.name ??
      (source.kind === 'github' ? (source.ref ?? 'main') : 'master');

    for (const b of localBranches) {
      await prisma.branch.create({
        data: { repositoryId, name: b.name, headSha: b.sha, isDefault: b.name === defaultBranchName },
      });
    }

    const reach = branchCommits(localBranches, bySha);
    for (const [name, shas] of reach) {
      const branch = await prisma.branch.findFirstOrThrow({
        where: { repositoryId, name },
        select: { id: true },
      });
      const shaList = [...shas];
      // First batch replaces (branch was just created), the rest connect.
      const [first, ...rest] = chunks(shaList, LINK_BATCH);
      if (first) {
        await prisma.branch.update({
          where: { id: branch.id },
          data: { commits: { set: first.map((sha) => ({ id: sha })) } },
        });
      }
      for (const linkChunk of rest) {
        await prisma.branch.update({
          where: { id: branch.id },
          data: { commits: { connect: linkChunk.map((sha) => ({ id: sha })) } },
        });
      }
    }
    await progress(85, 'graph');

    // ---- chapters ----------------------------------------------------------
    await prisma.changeChapter.deleteMany({ where: { repositoryId } });
    const releaseShas = new Set(tags.map((t) => t.sha));
    const planned = chapterize(commits, { releaseShas });

    for (const chapter of planned) {
      const { content, generatedBy } = await generateNarration(chapter, commits, repo.name);
      const created = await prisma.changeChapter.create({
        data: {
          repositoryId,
          title: chapter.title,
          description: chapter.description,
          order: chapter.order,
          commitCount: chapter.commitCount,
          startSha: chapter.startSha,
          endSha: chapter.endSha,
          narration: {
            create: {
              content,
              generatedBy,
            },
          },
        },
      });
      await prisma.commit.updateMany({
        where: { repositoryId, sha: { in: chapter.commitShas } },
        data: { chapterId: created.id },
      });
    }

    await prisma.tag.deleteMany({ where: { repositoryId } });
    for (const t of tags) {
      await prisma.tag.create({ data: { repositoryId, name: t.name, commitSha: t.sha } });
    }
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
      data: { status: 'COMPLETED', progress: 100, completedAt: new Date() },
    }).catch(() => {});
    await progress(100, 'finalize');
    await queue.publish({
      type: 'index.complete',
      jobId,
      repositoryId,
      commits: commits.length,
      chapters: planned.length,
      branches: localBranches.length,
      tags: tags.length,
      durationMs,
    });

    return {
      commits: commits.length,
      chapters: planned.length,
      branches: localBranches.length,
      tags: tags.length,
      durationMs,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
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
    await Git.clone(source.cloneUrl, tmp);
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
