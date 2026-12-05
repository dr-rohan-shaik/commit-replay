'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

interface TimelineProps {
  commits: Array<{ sha: string; authorDate: string; authorName: string }>;
  className?: string;
}

export function CommitTimeline({ commits, className }: TimelineProps) {
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
  
  if (commits.length === 0) return null;

  // Get visible range and time span
  const dates = commits.map(c => new Date(c.authorDate).getTime()).sort((a, b) => a - b);
  const minTime = dates[0];
  const maxTime = dates[dates.length - 1];
  const timeRange = maxTime - minTime || 1;

  const getPosition = (timestamp: number) => {
    return ((timestamp - minTime) / timeRange) * 100;
  };

  return (
    <div
      className={cn(
        'relative h-10 w-full overflow-x-auto border border-zinc-800/60 rounded-lg bg-zinc-900/40',
        className
      )}
    >
      {/* Timeline track */}
      <div className="absolute inset-y-0 left-0 right-0 flex items-center justify-between px-3 pointer-events-none">
        <span className="text-xs text-zinc-500">
          {new Date(dates[0]).toLocaleDateString()}
        </span>
        <span className="text-xs text-zinc-500">
          {new Date(dates[dates.length - 1]).toLocaleDateString()}
        </span>
      </div>

      {/* Commit marks */}
      <div className="absolute inset-y-0 left-0 right-0 flex items-center justify-between px-3">
        <div className="flex-1 flex items-center justify-between">
          {commits.map((commit, i) => {
            const pos = getPosition(new Date(commit.authorDate).getTime());
            return (
              <div
                key={commit.sha}
                onMouseEnter={() => setHighlightedIndex(i)}
                onMouseLeave={() => setHighlightedIndex(null)}
                className="relative flex-shrink-0 cursor-pointer"
                style={{
                  position: 'absolute',
                  left: `${pos}%`,
                  transform: 'translateX(-50%)',
                }}
              >
                <div
                  className={cn(
                    'h-4 w-4 rounded-full transition',
                    highlightedIndex === i
                      ? 'bg-sky-400 ring-2 ring-sky-300/30'
                      : 'bg-zinc-400 hover:ring-2 hover:ring-zinc-300/30'
                  )}
                />
                {highlightedIndex === i && (
                  <div
                    className="absolute bottom-full mb-2 rounded-md bg-zinc-800/90 px-2 py-1 text-xs text-zinc-200 whitespace-nowrap"
                    style={{ left: '50%', transform: 'translateX(-50%)' }}
                  >
                    {commit.authorName}: {commit.sha.slice(0, 7)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}