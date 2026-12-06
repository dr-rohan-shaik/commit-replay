'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type Mode = 'github' | 'local';

export function IndexForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('github');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('');
  const [localPath, setLocalPath] = useState('fixtures/sandbox');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const body =
        mode === 'github'
          ? { repo: repo.trim(), branch: branch.trim() || undefined }
          : { localPath: localPath.trim() };
      const res = await fetch('/api/repos', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        setError('Sign in to index repositories.');
        setBusy(false);
        return;
      }
      const data: { repositoryId?: string; error?: string } = await res.json();
      if (!res.ok || !data.repositoryId) {
        throw new Error(data.error ?? `request failed (${res.status})`);
      }
      router.push(`/repos/${data.repositoryId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 shadow-xl backdrop-blur"
    >
      <div className="mb-5 flex rounded-lg bg-zinc-800/80 p-1 text-sm font-medium">
        {(
          [
            ['github', 'GitHub repository'],
            ['local', 'Local path (dev)'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setMode(value);
              setError(null);
            }}
            className={`flex-1 rounded-md px-3 py-2 transition ${
              mode === value ? 'bg-sky-500 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === 'github' ? (
        <div className="space-y-3">
          <input
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="owner/repo — e.g. vercel/next.js"
            spellCheck={false}
            autoComplete="off"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950/80 px-4 py-3 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-sky-500 focus:outline-none"
            required
          />
          <input
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="branch (optional — defaults to the repository default)"
            spellCheck={false}
            autoComplete="off"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950/80 px-4 py-3 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-sky-500 focus:outline-none"
          />
          <p className="text-xs text-zinc-500">
            Accepts <code className="text-zinc-400">owner/repo</code>,{' '}
            <code className="text-zinc-400">owner/repo@branch</code> or a github.com URL.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <input
            value={localPath}
            onChange={(e) => setLocalPath(e.target.value)}
            placeholder="path to a local git repository"
            spellCheck={false}
            autoComplete="off"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950/80 px-4 py-3 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-sky-500 focus:outline-none"
            required
          />
          <p className="text-xs text-zinc-500">
            Relative to the monorepo root (e.g. <code className="text-zinc-400">fixtures/sandbox</code>) or
            absolute. The worker reads history directly from disk.
          </p>
        </div>
      )}

      {error && (
        <p className="mt-4 rounded-lg border border-red-900/60 bg-red-950/40 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="mt-6 w-full rounded-lg bg-sky-500 px-6 py-3 text-sm font-semibold text-white transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Starting…' : 'Replay this repository →'}
      </button>
    </form>
  );
}
