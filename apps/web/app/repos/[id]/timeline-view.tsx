'use client';

import { useEffect, useState, useMemo, useCallback } from 'react';
import { cn } from '@/lib/utils';
import type { Commit, Chapter } from './types';
import { CommitDiff } from './commit-diff';
import { CommitFilter } from './commit-filter';
import { NarrationRegenerator } from './narration-regenerator';
import { ExportDialog } from './export-dialog';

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
  repoId?: string;
  repoName?: string;
  repoOwner?: string;
}

export function TimelineView({ commits, chapters, repoId, repoName, repoOwner }: TimelineViewProps) {
  const [expandedCommits, setExpandedCommits] = useState<Set<string>>(new Set());
  const [activeChapter, setActiveChapter] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedSha, setCopiedSha] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentChapterIndex, setCurrentChapterIndex] = useState<number | null>(null);
  const [bookmarkedChapters, setBookmarkedChapters] = useState<Set<string>>(new Set());
  const [editingNarration, setEditingNarration] = useState<{ chapterId: string; content: string } | null>(null);
  const [savingNarration, setSavingNarration] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [filteredCommits, setFilteredCommits] = useState<Commit[]>(commits);

  // Load bookmarks from localStorage on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem('commit-replay-bookmarks');
      if (stored) setBookmarkedChapters(new Set(JSON.parse(stored)));
    } catch {
      // ignore parse errors
    }
  }, []);

  // Save bookmarks to localStorage when they change
  useEffect(() => {
    try {
      localStorage.setItem('commit-replay-bookmarks', JSON.stringify([...bookmarkedChapters]));
    } catch {
      // ignore write errors (private mode, etc.)
    }
  }, [bookmarkedChapters]);

  // Handle filtered commits from CommitFilter
  const handleFilterChange = useCallback((filtered: Commit[]) => {
    setFilteredCommits(filtered);
  }, []);

  // Filter chapters based on filtered commits
  const filteredChapters = useMemo(() => {
    return chapters.map(chapter => ({
      ...chapter,
      commits: chapter.commits.filter(c => filteredCommits.some(fc => fc.sha === c.sha)),
      commitCount: chapter.commits.filter(c => filteredCommits.some(fc => fc.sha === c.sha)).length,
    })).filter(c => c.commitCount > 0);
  }, [chapters, filteredCommits]);

  const toggleBookmark = (chapterId: string) => {
    setBookmarkedChapters(prev => {
      const next = new Set(prev);
      if (next.has(chapterId)) next.delete(chapterId);
      else next.add(chapterId);
      return next;
    });
  };

  // Export chapter as Markdown file
  const exportChapterMarkdown = (chapter: Chapter) => {
    const lines: string[] = [
      `# Chapter ${chapter.order + 1}: ${chapter.title}`,
      '',
      chapter.description ? `> ${chapter.description}` : '',
      '',
      chapter.narration?.content ? `## Story Narrative` : '',
      chapter.narration?.content ?? '',
      '',
      `## Commits (${chapter.commitCount})`,
      '',
    ];

    chapter.commits.forEach(commit => {
      const title = commit.message.split('\n', 1)[0] ?? commit.message;
      lines.push(`### ${commit.sha.slice(0, 7)} — ${title}`);
      lines.push(`- **Author:** ${commit.authorName}`);
      lines.push(`- **Date:** ${new Date(commit.authorDate).toLocaleString()}`);
      lines.push(`- **Changes:** +${commit.insertions} / −${commit.deletions} (${commit.filesChanged} files)`);
      if (commit.changedFiles && commit.changedFiles.length > 0) {
        lines.push(`- **Files:**`);
        commit.changedFiles.forEach(f => {
          const status = STATUS_ICONS[f.status] || '';
          lines.push(`  - ${status} ${f.path} (+${f.additions} / −${f.deletions})`);
        });
      }
      lines.push('');
    });

    const markdown = lines.join('\n');
    const blob = new Blob([markdown], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chapter-${chapter.order + 1}-${chapter.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Export commit summary as text file
  const exportCommitSummary = (commit: Commit) => {
    const lines: string[] = [
      `Commit: ${commit.sha}`,
      `Message: ${commit.message}`,
      `Author: ${commit.authorName}`,
      `Date: ${new Date(commit.authorDate).toLocaleString()}`,
      `Stats: +${commit.insertions} / −${commit.deletions} (${commit.filesChanged} files)`,
      '',
      'Files:',
    ];

    if (commit.changedFiles && commit.changedFiles.length > 0) {
      commit.changedFiles.forEach(f => {
        const status = STATUS_ICONS[f.status] || '';
        lines.push(`  ${status} ${f.path} (+${f.additions} / −${f.deletions})`);
      });
    } else {
      lines.push('  (no file details available)');
    }

    const text = lines.join('\n');
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `commit-${commit.sha.slice(0, 7)}-summary.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toggleCommit = (sha: string) => {
    setExpandedCommits(prev => {
      const next = new Set(prev);
      if (next.has(sha)) next.delete(sha);
      else next.add(sha);
      return next;
    });
  };

  const shareChapter = async (chapterId: string, chapterTitle: string) => {
    if (!repoId) return;
    try {
      const res = await fetch(`/api/repos/${repoId}/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterId }),
      });
      const data = await res.json();
      if (data.shareUrl) {
        await navigator.clipboard.writeText(data.shareUrl);
        alert(`Share link copied to clipboard:\n${data.shareUrl}`);
      } else {
        alert('Failed to create share link: ' + (data.error || 'Unknown error'));
      }
    } catch {
      alert('Failed to create share link');
    }
  };

  const startEditNarration = (chapterId: string, currentContent: string) => {
    setEditingNarration({ chapterId, content: currentContent });
  };

  const saveNarration = async (chapterId: string, content: string) => {
    setSavingNarration(true);
    try {
      const res = await fetch(`/api/repos/${repoId}/narration`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterId, content }),
      });
      if (!res.ok) throw new Error('Failed to save');
      setEditingNarration(null);
      // Reload page to show updated narration
      window.location.reload();
    } catch {
      alert('Failed to save narration');
    } finally {
      setSavingNarration(false);
    }
  };

  const cancelEditNarration = () => {
    setEditingNarration(null);
  };

  const handleNarrationRegenerated = (newContent: string, generatedBy: string) => {
    // Find the chapter and update its narration
    const chapter = chapters.find(c => c.narration && editingNarration?.chapterId === c.id);
    if (chapter && repoId) {
      saveNarration(chapter.id, newContent);
    }
  };

  const copySha = async (sha: string) => {
    try {
      await navigator.clipboard.writeText(sha);
      setCopiedSha(sha);
      setTimeout(() => setCopiedSha(null), 1500);
    } catch {
      // Clipboard may be unavailable (e.g., insecure context); fail silently.
    }
  };

  // Replay animation: step through chapters one at a time.
  useEffect(() => {
    if (!isPlaying || filteredChapters.length === 0) return;
    if (currentChapterIndex === null) {
      setCurrentChapterIndex(0);
      return;
    }
    const timer = setTimeout(() => {
      if (currentChapterIndex >= filteredChapters.length - 1) {
        setIsPlaying(false);
        return;
      }
      setCurrentChapterIndex(currentChapterIndex + 1);
    }, 2500);
    return () => clearTimeout(timer);
  }, [isPlaying, currentChapterIndex, filteredChapters.length]);

  // Keep the active chapter in sync with the replay cursor.
  useEffect(() => {
    if (currentChapterIndex !== null && filteredChapters[currentChapterIndex]) {
      setActiveChapter(filteredChapters[currentChapterIndex].order);
    }
  }, [currentChapterIndex, filteredChapters]);

  // Keyboard shortcut: left/right arrows move between chapters.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Skip when typing in the search box.
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      setActiveChapter(prev => {
        if (prev === null) return filteredChapters[0]?.order ?? null;
        const idx = filteredChapters.findIndex(c => c.order === prev);
        const nextIdx = e.key === 'ArrowRight'
          ? Math.min(idx + 1, filteredChapters.length - 1)
          : Math.max(idx - 1, 0);
        return filteredChapters[nextIdx]?.order ?? prev;
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filteredChapters]);

  // Filter commits within a chapter by the search query.
  const matchesSearch = (commit: Commit, query: string) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      commit.message.toLowerCase().includes(q) ||
      commit.authorName.toLowerCase().includes(q) ||
      commit.sha.toLowerCase().includes(q)
    );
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
      {/* Search, Filter and Playback Controls */}
      <div className="space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <input
              type="text"
              placeholder="Search commits by message, author, or SHA..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300"
                title="Clear search"
              >
                ✕
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setIsPlaying(!isPlaying);
                if (!isPlaying && currentChapterIndex === null) {
                  setCurrentChapterIndex(0);
                }
              }}
              className={cn(
                'flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-medium transition',
                isPlaying
                  ? 'bg-amber-500/10 text-amber-500 border border-amber-500/50 hover:bg-amber-500/20'
                  : 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/50 hover:bg-emerald-500/20'
              )}
            >
              {isPlaying ? (
                <>
                  <span className="text-[10px]">■</span> Pause Replay
                </>
              ) : (
                <>
                  <span className="text-[10px]">▶</span> {currentChapterIndex === null ? 'Play Story' : 'Resume Replay'}
                </>
              )}
            </button>
            {currentChapterIndex !== null && (
              <button
                onClick={() => {
                  setIsPlaying(false);
                  setCurrentChapterIndex(null);
                  setActiveChapter(null);
                }}
                className="flex h-10 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
                title="Stop and reset"
              >
                ⟲
              </button>
            )}
            {repoId && (
              <button
                onClick={() => setExportDialogOpen(true)}
                className="flex h-10 items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 text-sm text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200 hover:border-zinc-700"
                title="Export replay"
              >
                <span>📤</span>
                <span>Export</span>
              </button>
            )}
          </div>
        </div>

        {/* Advanced Commit Filter */}
        <CommitFilter
          commits={commits}
          onFilterChange={handleFilterChange}
        />
      </div>

      {/* Timeline visualization */}
      <div className="border border-zinc-800/60 rounded-lg bg-zinc-900/40 p-4">
        <h3 className="text-sm font-medium text-zinc-300 mb-3">Timeline</h3>
        
        {/* Timeline track */}
        <div className="relative h-12">
          {/* Chapter markers */}
          {filteredChapters.map(chapter => {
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
        {filteredChapters.map(chapter => (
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
                <div className="flex items-center gap-2">
                  <button
                    onClick={e => { e.stopPropagation(); toggleBookmark(chapter.id); }}
                    className={cn(
                      'p-1 rounded transition',
                      bookmarkedChapters.has(chapter.id)
                        ? 'text-amber-400 bg-amber-500/10'
                        : 'text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800'
                    )}
                    title={bookmarkedChapters.has(chapter.id) ? 'Remove bookmark' : 'Bookmark chapter'}
                    aria-label={bookmarkedChapters.has(chapter.id) ? 'Remove bookmark' : 'Bookmark chapter'}
                  >
                    {bookmarkedChapters.has(chapter.id) ? '★' : '☆'}
                  </button>
                  <button
                    onClick={e => { e.stopPropagation(); exportChapterMarkdown(chapter); }}
                    className="p-1 rounded text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 transition"
                    title="Export chapter as Markdown"
                    aria-label="Export chapter as Markdown"
                  >
                    ⬇
                  </button>
                  <button
                    onClick={e => { e.stopPropagation(); shareChapter(chapter.id, chapter.title); }}
                    className={cn("p-1 rounded text-zinc-500 hover:text-sky-400 hover:bg-zinc-800 transition", !repoId && 'opacity-50 cursor-not-allowed')}
                    title="Share this chapter"
                    aria-label="Share this chapter"
                    disabled={!repoId}
                  >
                    ⤴
                  </button>
                  {repoId && chapter.narration && (
                    <NarrationRegenerator
                      chapterId={chapter.id}
                      repoId={repoId}
                      chapterTitle={chapter.title}
                      currentContent={chapter.narration.content || ''}
                      currentGeneratedBy={chapter.narration.generatedBy || 'DETERMINISTIC'}
                      onRegenerated={handleNarrationRegenerated}
                    />
                  )}
                  {repoId && (
                    <button
                      onClick={e => { e.stopPropagation(); startEditNarration(chapter.id, chapter.narration?.content || ''); }}
                      className="p-1 rounded text-zinc-500 hover:text-sky-400 hover:bg-zinc-800 transition"
                      title="Edit narration"
                      aria-label="Edit narration"
                    >
                      ✎
                    </button>
                  )}
                  <span className="text-xs text-zinc-500 ml-2">
                    {chapter.commitCount} commits
                  </span>
                </div>
              </div>
              
              {chapter.description && (
                <p className="mt-1 text-sm text-zinc-400">
                  {chapter.description}
                </p>
              )}
              
              {chapter.narration?.content && (
                <div className="mt-3 border-l-2 border-sky-800/60 pl-3 bg-sky-950/20">
                  {editingNarration?.chapterId === chapter.id ? (
                    <div className="space-y-2">
                      <textarea
                        value={editingNarration.content}
                        onChange={e => setEditingNarration(prev => prev ? { ...prev, content: e.target.value } : null)}
                        className="w-full min-h-[120px] p-2 rounded border border-zinc-700 bg-zinc-900/40 text-sm text-zinc-200 outline-none focus:border-sky-500 resize-y font-sans"
                        placeholder="Write your custom narration..."
                      />
                      <div className="flex gap-2">
                        <button
                          onClick={() => saveNarration(chapter.id, editingNarration.content)}
                          disabled={savingNarration}
                          className="px-3 py-1.5 text-xs rounded border border-emerald-500/50 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-50"
                        >
                          {savingNarration ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          onClick={cancelEditNarration}
                          className="px-3 py-1.5 text-xs rounded border border-zinc-700 bg-zinc-800/30 text-zinc-400 hover:bg-zinc-800"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-400/80">
                          {chapter.narration.generatedBy === 'AI' ? '✨ AI Story' : 
                           chapter.narration.generatedBy === 'USER_EDIT' ? '✎ Custom Story' : 'Story Narrative'}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-sm text-zinc-300">
                        {chapter.narration.content}
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Chapter commits */}
            {activeChapter === chapter.order && chapter.commits && (
              <div className="border-t border-zinc-800/60 bg-zinc-800/10">
                <div className="max-h-96 overflow-y-auto">
                  <div className="divide-y divide-zinc-800/40">
                    {chapter.commits.filter(c => matchesSearch(c, searchQuery)).map(commit => {
                      const title = commit.message.split('\n', 1)[0] ?? commit.message;
                      const isExpanded = expandedCommits.has(commit.sha);
                      
                      return (
                        <div
                          key={commit.sha}
                          className="p-3 hover:bg-zinc-800/20 transition group"
                        >
                          <div className="flex items-start justify-between">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm text-zinc-200">
                                {commit.isMerge && (
                                  <span className="mr-1.5 text-xs text-violet-400">merge</span>
                                )}
                                {title}
                              </p>
                              <div className="mt-0.5 flex items-center gap-2 text-xs text-zinc-500">
                                <button
                                  onClick={e => {
                                    e.stopPropagation();
                                    copySha(commit.sha);
                                  }}
                                  className="font-mono text-zinc-400 hover:text-sky-400 transition"
                                  title="Copy SHA"
                                >
                                  {copiedSha === commit.sha ? 'Copied!' : commit.sha.slice(0, 7)}
                                </button>
                                <span>·</span>
                                <span>{commit.authorName}</span>
                                <span>·</span>
                                <span>{formatDate(commit.authorDate)}</span>
                              </div>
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

                          <div className="mt-2 flex items-center justify-between">
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                exportCommitSummary(commit);
                              }}
                              className="text-xs text-zinc-500 hover:text-sky-400 transition"
                              title="Export commit summary"
                            >
                              ⬇ Export summary
                            </button>
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                toggleCommit(commit.sha);
                              }}
                              className={cn(
                                'px-3 py-1.5 text-xs border border-zinc-800 bg-zinc-800/30',
                                'text-zinc-500 hover:text-zinc-200 hover:border-zinc-700 transition'
                              )}
                            >
                              {isExpanded ? 'Hide changes' : 'Show changes'}
                            </button>
                          </div>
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

      {/* Export Dialog */}
      <ExportDialog
        chapters={chapters}
        repoId={repoId || ''}
        repoName={repoName || ''}
        repoOwner={repoOwner || ''}
        isOpen={exportDialogOpen}
        onClose={() => setExportDialogOpen(false)}
      />
    </div>
  );
}