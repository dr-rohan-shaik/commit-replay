import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { prisma } from '@commit-replay/database';
import { IndexProgress, type ProgressSnapshot } from './progress';
import { RetryButton } from './retry-button';
import { TimelineView } from './timeline-view';
import { CommitCompare } from './commit-compare';
import type { Chapter } from './types';
import { getCurrentUser, requireRepoAccess } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function RepoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Require a signed-in user; the landing page offers the sign-in button.
  const user = await getCurrentUser(await headers());
  if (!user) {
    redirect('/');
  }

  // Verify user has access to this repository
  try {
    await requireRepoAccess(id, user);
  } catch {
    notFound(); // Treat forbidden as not found to avoid info leak
  }

  const repo = await prisma.repository.findUnique({
    where: { id },
    include: {
      indexingJobs: { orderBy: { createdAt: 'desc' }, take: 1 },
      _count: { select: { commits: true, chapters: true, branches: true, tags: true } },
    },
  });
  if (!repo) notFound();

  const label = `${repo.owner}/${repo.name}`;
  const job = repo.indexingJobs[0];
  const retrySource = repo.owner === 'local' && repo.clonePath ? { localPath: repo.clonePath } : { repo: label };

  // Active job → live progress view (also covers re-indexing a known repo).
  if (job && (job.status === 'PENDING' || job.status === 'RUNNING')) {
    const initial: ProgressSnapshot = {
      jobId: job.id,
      repositoryId: job.repositoryId,
      status: job.status,
      progress: job.progress,
      checkpoint: job.checkpoint,
      totalCommits: job.totalCommits,
      error: job.error,
    };
    return (
      <Shell>
        <IndexProgress jobId={job.id} repoLabel={label} initial={initial} />
        {repo.indexedAt && (
          <p className="mt-4 text-sm text-zinc-500">
            A replay already exists — the page switches over when re-indexing completes.
          </p>
        )}
      </Shell>
    );
  }

  // Nothing indexed and the last attempt failed → error state.
  if (job?.status === 'FAILED' && !repo.indexedAt) {
    return (
      <Shell>
        <div className="w-full max-w-xl rounded-2xl border border-red-900/60 bg-red-950/30 p-8">
          <h1 className="text-lg font-semibold text-red-200">
            Indexing failed for <span className="font-mono">{label}</span>
          </h1>
          <p className="mt-3 break-words font-mono text-xs leading-5 text-red-200/80">{job.error}</p>
          <div className="mt-6 flex gap-3">
            <RetryButton {...retrySource} label="Try again" />
            <Link
              href="/"
              className="rounded-lg px-4 py-2 text-sm text-zinc-400 transition hover:text-zinc-200"
            >
              ← Back
            </Link>
          </div>
        </div>
      </Shell>
    );
  }

  // Indexed → the replay itself.
  if (repo.indexedAt) {
    const chaptersData = await prisma.changeChapter.findMany({
      where: { repositoryId: repo.id },
      orderBy: { order: 'asc' },
      include: {
        narration: true,
        commits: {
          orderBy: { authorDate: 'desc' },
          include: {
            changedFiles: true,
          },
        },
      },
    });

    // Transform to frontend types
    const chapters: Chapter[] = chaptersData.map(c => ({
      id: c.id,
      order: c.order,
      title: c.title,
      description: c.description,
      commitCount: c.commitCount,
      startSha: c.startSha,
      endSha: c.endSha,
      narration: c.narration || undefined,
      commits: c.commits.map(commit => ({
        sha: commit.sha,
        message: commit.message,
        authorName: commit.authorName,
        authorDate: commit.authorDate.toISOString(),
        insertions: commit.insertions,
        deletions: commit.deletions,
        filesChanged: commit.filesChanged,
        isMerge: commit.isMerge,
        changedFiles: commit.changedFiles.map(f => ({
          path: f.path,
          oldPath: f.oldPath ?? undefined,
          additions: f.additions,
          deletions: f.deletions,
          status: f.status,
          fileType: f.fileType,
        })) || undefined,
      })),
    }));

    // Flatten all commits for timeline
    const allCommits = chapters.flatMap(c => c.commits);

    return (
      <Shell>
        <ReplayHeader
          label={label}
          defaultBranch={repo.defaultBranch}
          indexedAt={repo.indexedAt}
          counts={{
            commits: repo._count.commits,
            chapters: repo._count.chapters,
            branches: repo._count.branches,
            tags: repo._count.tags,
          }}
          retrySource={retrySource}
        />

        {chapters.length === 0 ? (
          <p className="mt-10 text-sm text-zinc-500">
            No chapters were generated — the repository may have no commits on the indexed branch.
          </p>
        ) : (
          <>
            <CommitCompare repoId={id} />
            <div className="mt-8 w-full">
              <TimelineView 
                commits={allCommits} 
                chapters={chapters} 
                repoId={id}
                repoName={repo.name}
                repoOwner={repo.owner}
              />
            </div>
          </>
        )}
      </Shell>
    );
  }

  // Repository exists but has never been indexed (no active job either).
  return (
    <Shell>
      <div className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-zinc-900/60 p-8 text-center">
        <h1 className="text-lg font-semibold text-zinc-100">
          <span className="font-mono text-sky-400">{label}</span> isn&apos;t indexed yet
        </h1>
        <div className="mt-6 flex justify-center">
          <RetryButton {...retrySource} label="Start indexing" />
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center px-6 py-14">
      <div className="flex w-full max-w-3xl flex-col items-center">
        <Link href="/" className="mb-8 text-sm text-zinc-500 transition hover:text-zinc-300">
          ← Commit<span className="text-sky-400">Replay</span>
        </Link>
        {children}
      </div>
    </main>
  );
}

function ReplayHeader({
  label,
  defaultBranch,
  indexedAt,
  counts,
  retrySource,
}: {
  label: string;
  defaultBranch: string | null;
  indexedAt: Date;
  counts: { commits: number; chapters: number; branches: number; tags: number };
  retrySource: { repo?: string; localPath?: string };
}) {
  return (
    <header className="w-full text-center">
      <h1 className="text-3xl font-bold tracking-tight">
        <span className="font-mono">{label}</span>
      </h1>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-sm text-zinc-400">
        <span>{counts.commits.toLocaleString('en-US')} commits</span>
        <span>{counts.chapters} chapters</span>
        <span>{counts.branches} branches</span>
        <span>{counts.tags} tags</span>
        {defaultBranch && <span className="font-mono text-zinc-500">⎇ {defaultBranch}</span>}
      </div>
      <div className="mt-4 flex items-center justify-center gap-4 text-xs text-zinc-600">
        <span>indexed {indexedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC</span>
        <RetryButton {...retrySource} label="Re-index" />
      </div>
    </header>
  );
}