import Link from 'next/link';
import { notFound } from 'next/navigation';
import { prisma } from '@commit-replay/database';
import { IndexProgress, type ProgressSnapshot } from './progress';
import { RetryButton } from './retry-button';

export const dynamic = 'force-dynamic';

interface CommitRowData {
  sha: string;
  message: string;
  authorName: string;
  authorDate: Date;
  insertions: number;
  deletions: number;
  filesChanged: number;
  isMerge: boolean;
}

export default async function RepoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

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
    const chapters = await prisma.changeChapter.findMany({
      where: { repositoryId: repo.id },
      orderBy: { order: 'asc' },
      include: {
        narration: true,
        commits: {
          orderBy: { authorDate: 'desc' },
          select: { sha: true, message: true, authorName: true, authorDate: true, insertions: true, deletions: true, filesChanged: true, isMerge: true },
        },
      },
    });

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
          <nav className="mt-8 flex flex-wrap gap-2">
            {chapters.map((chapter) => (
              <a
                key={chapter.id}
                href={`#chapter-${chapter.order}`}
                className="rounded-full border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs text-zinc-300 transition hover:border-sky-700 hover:text-sky-300"
              >
                {chapter.order + 1}. {chapter.title}
              </a>
            ))}
          </nav>
        )}

        <ol className="mt-8 w-full space-y-6">
          {chapters.map((chapter) => (
            <li
              key={chapter.id}
              id={`chapter-${chapter.order}`}
              className="scroll-mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6"
            >
              <header className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-xl font-semibold text-zinc-100">
                  <span className="mr-2 font-mono text-sm text-sky-400">
                    {String(chapter.order + 1).padStart(2, '0')}
                  </span>
                  {chapter.title}
                </h2>
                <span className="text-xs text-zinc-500">
                  {chapter.commitCount} commit{chapter.commitCount === 1 ? '' : 's'}
                  {chapter.startSha ? ` · ${chapter.startSha.slice(0, 7)}…${chapter.endSha?.slice(0, 7)}` : ''}
                </span>
              </header>

              {chapter.description && (
                <p className="mt-2 text-sm text-zinc-400">{chapter.description}</p>
              )}
              {chapter.narration?.content && (
                <div className="mt-4 border-l-2 border-sky-800/60 pl-4">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-400/80">
                      {chapter.narration.generatedBy === 'AI' ? '✨ AI Story' : 'Story Narrative'}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-6 text-zinc-300">
                    {chapter.narration.content}
                  </p>
                </div>
              )}

              <ul className="mt-5 divide-y divide-zinc-800/70 border-t border-zinc-800/70">
                {chapter.commits.map((commit) => (
                  <CommitRow key={commit.sha} commit={commit} />
                ))}
              </ul>
            </li>
          ))}
        </ol>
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

function CommitRow({ commit }: { commit: CommitRowData }) {
  const title = commit.message.split('\n', 1)[0] ?? commit.message;
  return (
    <li className="flex items-center justify-between gap-4 py-2.5 text-sm">
      <div className="min-w-0">
        <p className="truncate text-zinc-200">
          {commit.isMerge && <span className="mr-1.5 text-xs text-violet-400">merge</span>}
          {title}
        </p>
        <p className="mt-0.5 text-xs text-zinc-500">
          <span className="font-mono text-zinc-400">{commit.sha.slice(0, 7)}</span>
          {' · '}
          {commit.authorName}
          {' · '}
          {commit.authorDate.toISOString().slice(0, 10)}
        </p>
      </div>
      <div className="shrink-0 text-right font-mono text-xs">
        <span className="text-emerald-400">+{commit.insertions}</span>{' '}
        <span className="text-red-400">−{commit.deletions}</span>
        <span className="ml-2 text-zinc-600">{commit.filesChanged}f</span>
      </div>
    </li>
  );
}
