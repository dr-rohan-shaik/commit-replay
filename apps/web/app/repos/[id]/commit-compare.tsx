'use client';

import { useState, useEffect } from 'react';
import { cn } from '@/lib/utils';

interface CompareResult {
  from: { sha: string; message?: string; authorDate?: string; authorName?: string };
  to: { sha: string; message?: string; authorDate?: string; authorName?: string };
  diff: string;
}

export function CommitCompare({ repoId }: { repoId: string }) {
  const [fromRef, setFromRef] = useState('');
  const [toRef, setToRef] = useState('');
  const [result, setResult] = useState<CompareResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCompare = async () => {
    if (!fromRef.trim() || !toRef.trim()) {
      setError('Both "from" and "to" refs are required');
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch(`/api/repos/${repoId}/compare?from=${encodeURIComponent(fromRef)}&to=${encodeURIComponent(toRef)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Comparison failed');
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compare');
    } finally {
      setLoading(false);
    }
  };

  if (!result) {
    return (
      <div className="border border-zinc-800/60 rounded-lg bg-zinc-900/40 p-4">
        <h3 className="text-sm font-medium text-zinc-300 mb-3">Compare Commits / Branches</h3>
        <div className="space-y-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">From (commit SHA, branch, tag)</label>
            <input
              type="text"
              value={fromRef}
              onChange={e => setFromRef(e.target.value)}
              placeholder="e.g., main, abc1234, v1.0.0"
              className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">To (commit SHA, branch, tag)</label>
            <input
              type="text"
              value={toRef}
              onChange={e => setToRef(e.target.value)}
              placeholder="e.g., HEAD, feature/new-ui, def5678"
              className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50"
            />
          </div>
          {error && <p className="text-xs text-red-400">{error}</p>}
          <button
            onClick={handleCompare}
            disabled={loading || !fromRef.trim() || !toRef.trim()}
            className="w-full h-10 rounded-lg bg-sky-500/10 text-sky-400 border border-sky-500/50 text-sm font-medium transition hover:bg-sky-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Comparing...' : 'Compare'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="border border-zinc-800/60 rounded-lg bg-zinc-900/40">
      <div className="p-4 border-b border-zinc-800/60 flex items-center justify-between">
        <h3 className="text-sm font-medium text-zinc-300">Diff: {result.from.sha.slice(0, 7)} → {result.to.sha.slice(0, 7)}</h3>
        <button
          onClick={() => setResult(null)}
          className="text-zinc-500 hover:text-zinc-300 text-sm"
        >
          ← New comparison
        </button>
      </div>
      <div className="p-4 grid grid-cols-2 gap-4 text-xs text-zinc-400">
        <div>
          <p className="font-mono text-zinc-300">{result.from.message?.split('\n')[0] || 'No message'}</p>
          <p className="text-xs text-zinc-500">{result.from.authorName} · {result.from.authorDate ? new Date(result.from.authorDate).toLocaleString() : ''}</p>
        </div>
        <div className="text-right">
          <p className="font-mono text-zinc-300">{result.to.message?.split('\n')[0] || 'No message'}</p>
          <p className="text-xs text-zinc-500">{result.to.authorName} · {result.to.authorDate ? new Date(result.to.authorDate).toLocaleString() : ''}</p>
        </div>
      </div>
      <div className="p-4 border-t border-zinc-800/60 max-h-[500px] overflow-auto font-mono text-xs bg-zinc-950/50 rounded-b-lg">
        <pre className="whitespace-pre-wrap text-zinc-300">{result.diff}</pre>
      </div>
    </div>
  );
}