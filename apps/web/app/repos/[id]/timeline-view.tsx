'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import type { Commit, Chapter } from './types';
import { CommitDiff } from './commit-diff';

const STATUS_ICONS: Record<string, string> = {
  ADDED: '➕',
  MODIFIED: '✎',
  DELETED: '➖',
  RENAMED: '📝',
  COPIED: '📄',
};

interface TimelineViewProps {
  commits: Commit[];
  chapters: Chapter[];
}

export function TimelineView({ commits, chapters }: TimelineViewProps) {
  const [expandedCommits, setExpandedCommits] = useState<Set<string>>(new Set());
  const [activeChapter, setActiveChapter] = useState<number | null>(null);

  const toggleCommit = (sha: string) => {
    setExpandedCommits(prev => {
      const next = new Set(prev);
      if (next.has(sha)) next.delete(sha);
      else next.add(sha);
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

  // Get visible range and time span for timeline
  if (commits.length === 0) return null;

  const dates = commits.map(c => new Date(c.authorDate).getTime()).sort((a, b) => a - b);
  const minTime = dates[0];
  const maxTime = dates[dates.length - 1];
  const timeRange = maxTime - minTime || 1;

  const getPosition = (timestamp: number) => ((timestamp - minTime) / timeRange) * 100;

  return (
    <div className="space-y-6">
      {/* Timeline visualization */}
      <div className="border border-zinc-800/60 rounded-lg bg-zinc-900/40 p-4">
        <h3 className="text-sm font-medium text-zinc-300 mb-3">Timeline</h3>
        
        {/* Timeline track */}
        <div className="relative h-12">
          {/* Chapter markers */}
          {chapters.map(chapter => {
            // Find first commit in chapter
            const chapterCommit = chapter.commits?.[0];
            if (!chapterCommit) return null;
            
            const pos = getPosition(new Date(chapterCommit.authorDate).getTime());
            return (
              <div
                key={chapter.id}
                className="absolute bottom-0 flex flex-col items-center"
                style={{ left: `${pos}%` }}
              >
                <div 
                  className="w-2 h-4 rounded-t bg-sky-500"
                  title={chapter.title}
                />
                <span className="mt-1 text-xs text-zinc-400">
                  {chapter.order + 1}
                </span>
              </div>
            );
          })}
          
          {/* Time markers */}
          <div className="absolute inset-y-0 left-0 right-0 flex justify-between px-3 pointer-events-none">
            <span className="text-xs text-zinc-500">
              {new Date(dates[0]).toLocaleDateString()}
            </span>
            <span className="text-xs text-zinc-500">
              {new Date(dates[dates.length - 1]).toLocaleDateString()}
            </span>
          </div>
        </div>
      </div>

      {/* Chapter list */}
      <div className="space-y-4">
        {chapters.map(chapter => (
          <div key={chapter.id} className="border border-zinc-800/60 rounded-lg bg-zinc-900/40 overflow-hidden">
            {/* Chapter header */}
            <div 
              className={cn(
                'p-4 cursor-pointer transition',
                activeChapter === chapter.order ? 'bg-zinc-800/40' : 'hover:bg-zinc-800/20'
              )}
              onClick={() => setActiveChapter(activeChapter === chapter.order ? null : chapter.order)}
            >
              <div className="flex items-start justify-between">
                <h3 className="text-lg font-semibold text-zinc-100">
                  <span className="font-mono text-sm text-sky-400 mr-2">
                    {String(chapter.order + 1).padStart(2, '0')}
                  </span>
                  {chapter.title}
                </h3>
                <span className="text-xs text-zinc-500">
                  {chapter.commitCount} commits
                </span>
              </div>
              
              {chapter.description && (
                <p className="mt-1 text-sm text-zinc-400">
                  {chapter.description}
                </p>
              )}
              
              {chapter.narration?.content && (
                <div className="mt-3 border-l-2 border-sky-800/60 pl-3 bg-sky-950/20">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-400/80">
                      {chapter.narration.generatedBy === 'AI' ? '✨ AI Story' : 'Story Narrative'}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-zinc-300">
                    {chapter.narration.content}
                  </p>
                </div>
              )}
            </div>

            {/* Chapter commits */}
            {activeChapter === chapter.order && chapter.commits && (
              <div className="border-t border-zinc-800/60 bg-zinc-800/10">
                <div className="max-h-96 overflow-y-auto">
                  <div className="divide-y divide-zinc-800/40">
                    {chapter.commits.map(commit => {
                      const title = commit.message.split('\n', 1)[0] ?? commit.message;
                      const isExpanded = expandedCommits.has(commit.sha);
                      
                      return (
                        <div
                          key={commit.sha}
                          className="p-3 hover:bg-zinc-800/20 transition"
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
                              <div className="mt-2 border-t border-zinc-800/40 pt-2">
                                <div className="flex items-center gap-2 text-xs text-zinc-500">
                                  {STATUS_ICONS[commit.changedFiles[0].status]}
                                  <span>{commit.changedFiles.length} file(s)</span>
                                </div>
                              </div>

                              {isExpanded && commit.changedFiles && (
                                <CommitDiff
                                  files={commit.changedFiles}
                                  className="mt-2"
                                />
                              )}
                            </>
                          )}

                          <button
                            onClick={e => {
                              e.stopPropagation();
                              toggleCommit(commit.sha);
                            }}
                            className={cn(
                              'mt-2 w-full border-t border-zinc-800/40 bg-zinc-800/30 px-3 py-2 text-xs',
                              'text-zinc-500 hover:text-zinc-200 transition'
                            )}
                          >
                            {isExpanded ? 'Hide changes' : 'Show changes'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}