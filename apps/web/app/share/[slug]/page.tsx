import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@commit-replay/database';
import { TimelineView } from '@/app/repos/[id]/timeline-view';
import type { Chapter } from '@/app/repos/[id]/types';

export const dynamic = 'force-dynamic';

export async function generateStaticParams() {
  return [];
}

export default async function SharePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  const publication = await prisma.replayPublication.findUnique({
    where: { url: slug },
    include: {
      replay: {
        include: {
          repository: true,
          chapters: {
            orderBy: { order: 'asc' },
            include: {
              narration: true,
              commits: {
                orderBy: { authorDate: 'desc' },
                include: { changedFiles: true },
              },
            },
          },
        },
      },
    },
  });

  if (!publication || publication.replay.status !== 'PUBLISHED') {
    notFound();
  }

  const replay = publication.replay;
  const repo = replay.repository;

  // Increment referrer count
  await prisma.replayPublication.update({
    where: { id: publication.id },
    data: { referrerCount: { increment: 1 } },
  });

  const chapters: Chapter[] = replay.chapters.map(c => ({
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

  const allCommits = chapters.flatMap(c => c.commits);

  return (
    <main className="flex min-h-screen flex-col items-center px-6 py-14">
      <div className="flex w-full max-w-3xl flex-col items-center">
        <Link
          href="/"
          className="mb-8 text-sm text-zinc-500 transition hover:text-zinc-300"
        >
          ← Commit<span className="text-sky-400">Replay</span>
        </Link>

        <header className="w-full text-center mb-8">
          <h1 className="text-3xl font-bold tracking-tight">
            <span className="font-mono">{repo.owner}/{repo.name}</span>
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Shared replay — {replay.chapters.length} chapters
          </p>
        </header>

        {chapters.length === 0 ? (
          <p className="mt-10 text-sm text-zinc-500">
            No chapters available in this shared replay.
          </p>
        ) : (
          <div className="mt-8 w-full">
            <TimelineView commits={allCommits} chapters={chapters} repoId={repo.id} />
          </div>
        )}

        <footer className="mt-12 text-center text-xs text-zinc-600">
          <p>Shared via Commit Replay</p>
          <p className="mt-1">
            <Link href="/" className="text-sky-400 hover:underline">
              Create your own replay
            </Link>
          </p>
        </footer>
      </div>
    </main>
  );
}