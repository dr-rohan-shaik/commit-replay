'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import type { ChangedFile } from '@commit-replay/database';

interface Commit {
  sha: string;
  message: string;
  authorName: string;
  authorDate: string;
  insertions: number;
  deletions: number;
  filesChanged: number;
  isMerge: boolean;
  changedFiles?: ChangedFile[];
}

interface CommitRowProps {
  commit: Commit;
  isSelected?: boolean;
  onClick?: () => void;
  showDetails?: boolean;
}

const STATUS_ICONS: Record<string, string> = {
  ADDED: '➕',
  MODIFIED: '✎',
  DELETED: '➖',
  RENAMED: '📝',
  COPIED: '📄',
};

export function CommitRow({ commit, isSelected, onClick, showDetails }: CommitRowProps) {
  const [expanded, setExpanded] = useState(showDetails);
  const title = commit.message.split('\n', 1)[0] ?? commit.message;

  return (
    <div
      className={cn(
        'rounded-lg border transition',
        isSelected
          ? 'border-sky-500 bg-sky-500/10'
          : 'border-zinc-800/60 bg-zinc-900/40 hover:border-zinc-700',
        onClick && 'cursor-pointer',
      )}
    >
      <div
        className="flex items-start justify-between gap-4 p-3"
        onClick={onClick}
      >
        <div className="flex-1">
          <p className="text-sm text-zinc-200">
            {commit.isMerge && (
              <span className="mr-1.5 text-xs text-violet-400">merge</span>
            )}
            {title}
          </p>
          <p className="mt-0.5 text-xs text-zinc-500">
            <span className="font-mono text-zinc-400">{commit.sha.slice(0, 7)}</span>
            {' · '}
            {commit.authorName}
            {' · '}
            {new Date(commit.authorDate).toLocaleDateString()}
          </p>
        </div>
        <div className="shrink-0">
          <div className="flex items-center gap-3 text-xs font-mono text-zinc-400">
            <span className={cn(+commit.insertions > 0 ? 'text-emerald-400' : 'text-zinc-500')}>
              +{commit.insertions}
            </span>
            <span className={cn(commit.deletions > 0 ? 'text-red-400' : 'text-zinc-500')}>
              −{commit.deletions}
            </span>
          </div>
          {commit.changedFiles && commit.changedFiles.length > 0 && (
            <div className="mt-1 text-xs text-zinc-600">
              {STATUS_ICONS[commit.changedFiles[0].status]} {commit.changedFiles.length} file(s)
            </div>
          )}
        </div>
      </div>

      {expanded && commit.changedFiles && commit.changedFiles.length > 0 && (
        <div className="border-t border-zinc-800/60 bg-zinc-800/10 p-3">
          <div className="text-xs text-zinc-500 mb-2">Files changed:</div>
          <div className="flex flex-wrap gap-2">
            {commit.changedFiles.slice(0, 8).map((file, i) => (
              <span
                key={i}
                className={cn(
                  'rounded border px-2 py-0.5 text-xs font-mono',
                  file.status === 'ADDED' && 'border-emerald-500/60 text-emerald-400',
                  file.status === 'MODIFIED' && 'border-sky-500/60 text-sky-400',
                  file.status === 'DELETED' && 'border-red-500/60 text-red-400',
                )}
              >
                {file.path.slice(0, 30)}
                {file.path.length > 30 && '…'}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}