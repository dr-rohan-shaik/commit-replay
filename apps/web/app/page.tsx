import Link from 'next/link';
import { prisma } from '@commit-replay/database';
import { IndexForm } from './index-form';

export const dynamic = 'force-dynamic';

async function recentRepos() {
  try {
    return await prisma.repository.findMany({
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: { id: true, owner: true, name: true, indexedAt: true, defaultBranch: true },
    });
  } catch {
    return [];
  }
}

function formatWhen(date: Date | null): string {
  if (!date) return 'not indexed yet';
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default async function Home() {
  const repos = await recentRepos();

  return (
    <main className="flex min-h-screen flex-col items-center px-6 py-20">
      <div className="flex w-full max-w-3xl flex-col items-center text-center">
        <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
          Commit<span className="text-sky-400">Replay</span>
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-zinc-400">
          Turn any repository&apos;s commit history into an interactive, replayable story. Chapters,
          author stats, and diffs — all deterministic from real git history.
        </p>

        <div className="mt-12 flex w-full justify-center">
          <IndexForm />
        </div>

        {repos.length > 0 && (
          <section className="mt-16 w-full max-w-xl text-left">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-zinc-500">
              Recent workspaces
            </h2>
            <ul className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-900/40">
              {repos.map((repo) => (
                <li key={repo.id}>
                  <Link
                    href={`/repos/${repo.id}`}
                    className="flex items-center justify-between px-4 py-3 transition hover:bg-zinc-800/40"
                  >
                    <span className="font-mono text-sm text-zinc-200">
                      {repo.owner}/{repo.name}
                    </span>
                    <span className="text-xs text-zinc-500">{formatWhen(repo.indexedAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
