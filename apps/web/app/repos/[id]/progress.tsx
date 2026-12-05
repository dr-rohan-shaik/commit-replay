'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export interface ProgressSnapshot {
  jobId: string;
  repositoryId: string | null;
  status: string;
  progress: number;
  checkpoint: number | null;
  totalCommits: number | null;
  error: string | null;
}

const STAGES = ['prepare', 'history', 'commits', 'graph', 'chapters', 'finalize'] as const;

export function IndexProgress({
  jobId,
  repoLabel,
  initial,
}: {
  jobId: string;
  repoLabel: string;
  initial: ProgressSnapshot;
}) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [stage, setCurrentStage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const finished = useRef(false);

  useEffect(() => {
    const es = new EventSource(`/api/events/${jobId}`);

    const apply = (patch: Partial<ProgressSnapshot>) =>
      setState((prev) => ({ ...prev, ...patch }));

    es.addEventListener('snapshot', (e) => {
      const data = JSON.parse((e as MessageEvent).data) as ProgressSnapshot;
      apply(data);
    });
    es.addEventListener('progress', (e) => {
      const data = JSON.parse((e as MessageEvent).data) as {
        progress: number;
        stage: string;
        checkpoint?: number;
      };
      apply({ status: 'RUNNING', progress: data.progress, checkpoint: data.checkpoint ?? null });
      setCurrentStage(data.stage);
    });
    es.addEventListener('complete', () => {
      finished.current = true;
      setDone(true);
      es.close();
      router.refresh();
    });
    es.addEventListener('failed', (e) => {
      const data = JSON.parse((e as MessageEvent).data) as { error: string };
      finished.current = true;
      apply({ status: 'FAILED', error: data.error });
      es.close();
    });
    es.onerror = () => {
      // The stream ends after a terminal event or the server lifetime cap;
      // EventSource retries on its own unless we closed it.
      if (finished.current) es.close();
    };

    return () => es.close();
  }, [jobId, router]);

  const currentStageIndex = stage ? STAGES.indexOf(stage as (typeof STAGES)[number]) : -1;

  return (
    <div className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-zinc-900/60 p-8">
      <h1 className="text-lg font-semibold text-zinc-100">
        Indexing <span className="font-mono text-sky-400">{repoLabel}</span>
      </h1>
      <p className="mt-1 text-sm text-zinc-500">job {jobId}</p>

      <div className="mt-6">
        <div className="mb-2 flex justify-between text-sm">
          <span className="text-zinc-400">
            {done
              ? 'Finishing up…'
              : state.status === 'FAILED'
                ? 'Failed'
                : stage
                  ? `stage: ${stage}`
                  : 'queued'}
          </span>
          <span className="font-mono text-zinc-300">{Math.round(state.progress)}%</span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              state.status === 'FAILED' ? 'bg-red-500' : 'bg-sky-500'
            }`}
            style={{ width: `${Math.min(100, Math.max(2, state.progress))}%` }}
          />
        </div>
      </div>

      <ol className="mt-6 space-y-2">
        {STAGES.map((name, i) => {
          const reached = state.status === 'FAILED' ? i < currentStageIndex : i <= currentStageIndex || done;
          return (
            <li key={name} className="flex items-center gap-3 text-sm">
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] ${
                  reached
                    ? 'border-sky-500 bg-sky-500/20 text-sky-400'
                    : 'border-zinc-700 text-zinc-600'
                }`}
              >
                {i + 1}
              </span>
              <span className={reached ? 'text-zinc-200' : 'text-zinc-600'}>{name}</span>
            </li>
          );
        })}
      </ol>

      {state.totalCommits !== null && (
        <p className="mt-4 text-sm text-zinc-400">
          {state.checkpoint ?? 0} / {state.totalCommits} commits persisted
        </p>
      )}

      {state.status === 'FAILED' && state.error && (
        <div className="mt-6 rounded-lg border border-red-900/60 bg-red-950/40 px-4 py-3 text-sm text-red-300">
          <p className="font-medium">Indexing failed</p>
          <p className="mt-1 break-words font-mono text-xs leading-5 text-red-200/80">{state.error}</p>
        </div>
      )}
    </div>
  );
}
