'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

interface ChangedFileInfo {
  path: string;
  oldPath?: string | null;
  additions: number;
  deletions: number;
  status: 'ADDED' | 'COPIED' | 'MODIFIED' | 'RENAMED' | 'DELETED';
  fileType: 'CODE' | 'DOCUMENTATION' | 'CONFIG' | 'TEST' | 'BINARY' | 'OTHER';
}

interface CommitDiffProps {
  files: ChangedFileInfo[];
  className?: string;
}

const STATUS_COLORS: Record<string, string> = {
  ADDED: 'text-emerald-400',
  MODIFIED: 'text-sky-400',
  DELETED: 'text-red-400',
  RENAMED: 'text-amber-400',
  COPIED: 'text-violet-400',
};

const STATUS_ICONS: Record<string, string> = {
  ADDED: '➕',
  MODIFIED: '✎',
  DELETED: '➖',
  RENAMED: '📝',
  COPIED: '📄',
};

export function CommitDiff({ files, className }: CommitDiffProps) {
  const [showAll, setShowAll] = useState(false);
  const displayCount = 6;
  const shouldTruncate = files.length > displayCount;
  const filesToShow = showAll ? files : files.slice(0, displayCount);

  if (files.length === 0) return null;

  return (
    <div className={cn('mt-3 w-full overflow-x-auto', className)}>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-zinc-800/70">
            <th className="px-2 py-1 text-left text-zinc-500">Status</th>
            <th className="px-2 py-1 text-left text-zinc-500">File</th>
            <th className="px-2 py-1 text-right text-zinc-500">±</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/40">
          {filesToShow.map((file, i) => (
            <tr key={i} className="hover:bg-zinc-800/20">
              <td className={cn('px-2 py-1 font-mono', STATUS_COLORS[file.status])}>
                {STATUS_ICONS[file.status]}
              </td>
              <td className="px-2 py-1 font-mono text-zinc-300">
                {file.oldPath && file.oldPath !== file.path ? (
                  <>
                    <span className="text-zinc-500">{file.oldPath}</span>
                    <span className="mx-1 text-zinc-600">→</span>
                    <span>{file.path}</span>
                  </>
                ) : (
                  file.path
                )}
              </td>
              <td className={cn('px-2 py-1 text-right font-mono', file.additions > 0 ? 'text-emerald-400' : 'text-zinc-500')}>
                {file.additions > 0 && `+${file.additions}`}
                {file.deletions > 0 && <span className="text-red-400">−{file.deletions}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      
      {shouldTruncate && (
        <button
          onClick={() => setShowAll(!showAll)}
          className="mt-2 text-xs text-zinc-400 hover:text-zinc-200"
        >
          {showAll ? 'Show less' : `+${files.length - displayCount} more files`}
        </button>
      )}
    </div>
  );
}