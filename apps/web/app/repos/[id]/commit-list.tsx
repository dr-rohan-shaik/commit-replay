'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import type { Commit, FileChange } from './types';
import { CommitDiff } from './commit-diff';

interface CommitListProps {
  commits: Commit[];
  className?: string;
}

const STATUS_ICONS: Record<string, string> = {
  ADDED: '➕',
  MODIFIED: '✎',
  DELETED: '➖',
  RENAMED: '📝',
  COPIED: '📄',
};

export function CommitList({ commits, className }: CommitListProps) {
  const [expandedCommits, setExpandedCommits] = useState<Set<string>>(new Set());

  const toggleCommit = (sha: string) => {
    setExpandedCommits(prev => {
      const next = new Set(prev);
      if (next.has(sha)) {
        next.delete(sha);
      } else {
        next.add(sha);
      }
      return next;
    });
  };

  const formatDate = (date: string) => {
    const d = new Date(date);
    const now = new Date();
    const diffHours = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60));
    
    if (diffHours < 1) return 'just now';
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffHours < 168) return `${Math.floor(diffHours / 24)}d ago`;
    return d.toLocaleDateString();
  };

  return (
    <div className={cn('space-y-2', className)}>
      {commits.map(commit => {
        const title = commit.message.split('\n', 1)[0] ?? commit.message;
        const isExpanded = expandedCommits.has(commit.sha);
        
        return (
          <div
            key={commit.sha}
            className={cn(
              'border border-zinc-800/60 rounded-lg bg-zinc-900/40 transition',
              'hover:border-zinc-700'
            )}
          >
            <div
              className="p-3 cursor-pointer"
              onClick={() => toggleCommit(commit.sha)}
            >
              <div className="flex items-start justify-between">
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
                    {formatDate(commit.authorDate)}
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
                </div>
              </div>

              {commit.changedFiles && commit.changedFiles.length > 0 && (
                <>
                  <div className="mt-2 border-t border-zinc-800/60 pt-2">
                    <div className="flex items-center gap-2 text-xs text-zinc-500">
                      {Object.entries(STATUS_ICONS).find(([k]) => 
                        commit.changedFiles?.some(f => f.status === k)
                      )}
                      <span>{commit.changedFiles.length} file(s)</span>
                    </div>
                  </div>

                  {isExpanded && commit.changedFiles && (
                    <CommitDiff 
                      files={commit.changedFiles as FileChange[]}
                    />
                  )}
                </>
              )}
            </div>

            {commit.changedFiles && commit.changedFiles.length > 0 && (
              <button
                onClick={e => {
                  e.stopPropagation();
                  toggleCommit(commit.sha);
                }}
                className={cn(
                  'w-full border-t border-zinc-800/60 bg-zinc-800/30 px-3 py-2 text-xs',
                  isExpanded ? 'text-zinc-400' : 'text-zinc-500',
                  'hover:text-zinc-200 transition'
                )}
              >
                {isExpanded ? 'Hide changes' : 'Show changes'}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}