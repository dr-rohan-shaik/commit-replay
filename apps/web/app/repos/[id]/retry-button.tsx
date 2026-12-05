'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Re-requests indexing for this repository (POST /api/repos is idempotent:
 * an in-flight job is reused instead of duplicated).
 */
export function RetryButton({ repo, localPath, label }: { repo?: string; localPath?: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function retry() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch('/api/repos', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(repo ? { repo } : { localPath }),
      });
      if (res.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      onClick={retry}
      disabled={busy}
      className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:border-zinc-500 disabled:opacity-60"
    >
      {busy ? 'Starting…' : (label ?? 'Retry indexing')}
    </button>
  );
}
