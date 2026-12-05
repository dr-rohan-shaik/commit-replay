'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { GithubRepoItem } from './api/github/repos/route';

export function GithubRepoSelector({ onSelect }: { onSelect?: (fullName: string) => void }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const [repos, setRepos] = useState<GithubRepoItem[]>([]);
  const [search, setSearch] = useState('');
  const [indexing, setIndexing] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/github/repos')
      .then((res) => res.json())
      .then((data) => {
        setAuthenticated(data.authenticated ?? false);
        setHasToken(data.hasGithubToken ?? false);
        setRepos(data.repos ?? []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="py-4 text-center text-xs text-zinc-500">
        Checking GitHub repositories…
      </div>
    );
  }

  if (!authenticated || !hasToken || repos.length === 0) {
    return null;
  }

  const filtered = repos.filter((r) =>
    r.fullName.toLowerCase().includes(search.toLowerCase()) ||
    (r.description?.toLowerCase().includes(search.toLowerCase())),
  );

  async function handleReplay(fullName: string) {
    if (indexing) return;
    setIndexing(fullName);
    if (onSelect) {
      onSelect(fullName);
      return;
    }
    try {
      const res = await fetch('/api/repos', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ repo: fullName }),
      });
      const data = await res.json();
      if (res.ok && data.repositoryId) {
        router.push(`/repos/${data.repositoryId}`);
      }
    } finally {
      setIndexing(null);
    }
  }

  return (
    <div className="mt-6 w-full max-w-xl rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
      <div className="flex items-center justify-between pb-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Your GitHub Repositories
        </h3>
        <span className="text-xs text-zinc-500">{repos.length} found</span>
      </div>

      <input
        type="text"
        placeholder="Filter your repositories…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="w-full rounded-md border border-zinc-800 bg-zinc-950/60 px-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-sky-500 focus:outline-none"
      />

      <ul className="mt-3 max-h-56 divide-y divide-zinc-800/60 overflow-y-auto">
        {filtered.map((repo) => (
          <li key={repo.id} className="flex items-center justify-between py-2 text-xs">
            <div className="min-w-0 pr-3">
              <div className="flex items-center gap-1.5">
                <span className="font-mono font-medium text-zinc-200">{repo.fullName}</span>
                {repo.private && (
                  <span className="rounded bg-zinc-800 px-1 py-0.2 text-[10px] text-zinc-400">
                    private
                  </span>
                )}
              </div>
              {repo.description && (
                <p className="truncate text-zinc-500">{repo.description}</p>
              )}
            </div>
            <button
              onClick={() => handleReplay(repo.fullName)}
              disabled={indexing === repo.fullName}
              className="shrink-0 rounded border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs font-medium text-sky-400 transition hover:border-sky-500 hover:bg-sky-500/10 disabled:opacity-50"
            >
              {indexing === repo.fullName ? 'Starting…' : 'Replay →'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
