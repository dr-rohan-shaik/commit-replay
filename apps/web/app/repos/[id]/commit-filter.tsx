'use client';

import { useState, useEffect, useMemo } from 'react';
import { cn } from '@/lib/utils';
import type { Commit, FileChange } from './types';

interface CommitFilterProps {
  commits: Commit[];
  onFilterChange: (filteredCommits: Commit[]) => void;
  className?: string;
}

export function CommitFilter({ commits, onFilterChange, className }: CommitFilterProps) {
  const [messageSearch, setMessageSearch] = useState('');
  const [authorFilter, setAuthorFilter] = useState<string[]>([]);
  const [fileTypeFilter, setFileTypeFilter] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showOnlyMerges, setShowOnlyMerges] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [isExpanded, setIsExpanded] = useState(true);

  // Get unique authors and file types from commits
  const uniqueAuthors = useMemo(() => {
    const authors = new Set<string>();
    commits.forEach(c => authors.add(c.authorName));
    return Array.from(authors).sort();
  }, [commits]);

  const uniqueFileTypes = useMemo(() => {
    const types = new Set<string>();
    commits.forEach(c => {
      c.changedFiles?.forEach(f => types.add(f.fileType));
    });
    return Array.from(types).sort();
  }, [commits]);

  // Apply filters
  const filteredCommits = useMemo(() => {
    return commits.filter(commit => {
      // Message search
      if (messageSearch.trim()) {
        const q = messageSearch.toLowerCase();
        if (!commit.message.toLowerCase().includes(q) && 
            !commit.sha.toLowerCase().includes(q)) {
          return false;
        }
      }

      // Author filter
      if (authorFilter.length > 0 && !authorFilter.includes(commit.authorName)) {
        return false;
      }

      // File type filter
      if (fileTypeFilter.length > 0 && commit.changedFiles) {
        const hasMatchingFileType = commit.changedFiles.some(f => 
          fileTypeFilter.includes(f.fileType)
        );
        if (!hasMatchingFileType) return false;
      }

      // Date range filter
      const commitDate = new Date(commit.authorDate);
      if (dateFrom && commitDate < new Date(dateFrom)) return false;
      if (dateTo && commitDate > new Date(dateTo + 'T23:59:59')) return false;

      // Merge filter
      if (showOnlyMerges && !commit.isMerge) return false;

      return true;
    });
  }, [commits, messageSearch, authorFilter, fileTypeFilter, dateFrom, dateTo, showOnlyMerges]);

  // Notify parent of filtered commits
  useEffect(() => {
    onFilterChange(filteredCommits);
  }, [filteredCommits, onFilterChange]);

  // Check if any filters are active
  const hasActiveFilters = messageSearch || 
    authorFilter.length > 0 || 
    fileTypeFilter.length > 0 || 
    dateFrom || 
    dateTo || 
    showOnlyMerges;

  const clearAllFilters = () => {
    setMessageSearch('');
    setAuthorFilter([]);
    setFileTypeFilter([]);
    setDateFrom('');
    setDateTo('');
    setShowOnlyMerges(false);
  };

  const FILE_TYPE_LABELS: Record<string, string> = {
    CODE: 'Code',
    DOCUMENTATION: 'Docs',
    CONFIG: 'Config',
    TEST: 'Tests',
    BINARY: 'Binary',
    OTHER: 'Other',
  };

  const FILE_TYPE_COLORS: Record<string, string> = {
    CODE: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30',
    DOCUMENTATION: 'bg-sky-500/20 text-sky-400 border-sky-500/30',
    CONFIG: 'bg-amber-500/20 text-amber-400 border-amber-500/30',
    TEST: 'bg-violet-500/20 text-violet-400 border-violet-500/30',
    BINARY: 'bg-red-500/20 text-red-400 border-red-500/30',
    OTHER: 'bg-zinc-500/20 text-zinc-400 border-zinc-500/30',
  };

  return (
    <div className={cn('border border-zinc-800/60 rounded-lg bg-zinc-900/40', className)}>
      {/* Header */}
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full p-4 flex items-center justify-between cursor-pointer hover:bg-zinc-800/20 transition"
        aria-expanded={isExpanded}
      >
        <div className="flex items-center gap-3">
          <span className="text-lg">🔍</span>
          <h3 className="font-semibold text-zinc-100">Commit Filters</h3>
          {hasActiveFilters && (
            <span className="px-2 py-0.5 text-xs rounded-full bg-sky-500/20 text-sky-400 border border-sky-500/30">
              {filteredCommits.length} / {commits.length}
            </span>
          )}
        </div>
        <span className={cn('transition-transform', isExpanded ? 'rotate-180' : '')}>
          ▼
        </span>
      </button>

      {isExpanded && (
        <div className="border-t border-zinc-800/60 p-4 space-y-4">
          {/* Quick search */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">
              Search messages & SHAs
            </label>
            <div className="relative">
              <input
                type="text"
                placeholder="Search commit messages, authors, or SHAs..."
                value={messageSearch}
                onChange={e => setMessageSearch(e.target.value)}
                className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60"
              />
              {messageSearch && (
                <button
                  onClick={() => setMessageSearch('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300"
                  title="Clear search"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Advanced filters toggle */}
          <button
            onClick={() => setShowAdvanced(!showAdvanced)}
            className={cn(
              'flex items-center gap-2 text-sm text-zinc-400 hover:text-zinc-200 transition',
              showAdvanced && 'text-sky-400'
            )}
          >
            <span>{showAdvanced ? '▲' : '▼'}</span>
            <span>Advanced filters</span>
            {hasActiveFilters && (
              <button
                onClick={clearAllFilters}
                className="ml-auto text-xs text-zinc-500 hover:text-zinc-300 underline"
              >
                Clear all
              </button>
            )}
          </button>

          {showAdvanced && (
            <div className="space-y-4 pt-2 border-t border-zinc-800/40">
              {/* Author filter */}
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-2">
                  Authors ({uniqueAuthors.length})
                </label>
                <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
                  {uniqueAuthors.map(author => (
                    <label
                      key={author}
                      className={cn(
                        'flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer transition',
                        authorFilter.includes(author)
                          ? 'bg-sky-500/10 border-sky-500/50 text-sky-400'
                          : 'border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:bg-zinc-800/30'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={authorFilter.includes(author)}
                        onChange={e => {
                          setAuthorFilter(prev => e.target.checked
                            ? [...prev, author]
                            : prev.filter(a => a !== author)
                          );
                        }}
                        className="rounded border-zinc-700 text-sky-500 focus:ring-sky-500"
                      />
                      <span>{author}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* File type filter */}
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-2">
                  File types
                </label>
                <div className="flex flex-wrap gap-2">
                  {uniqueFileTypes.map(type => (
                    <label
                      key={type}
                      className={cn(
                        'flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs cursor-pointer transition',
                        fileTypeFilter.includes(type)
                          ? 'bg-sky-500/10 border-sky-500/50 text-sky-400'
                          : `border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:bg-zinc-800/30 ${FILE_TYPE_COLORS[type] || ''}`
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={fileTypeFilter.includes(type)}
                        onChange={e => {
                          setFileTypeFilter(prev => e.target.checked
                            ? [...prev, type]
                            : prev.filter(t => t !== type)
                          );
                        }}
                        className="rounded border-zinc-700 text-sky-500 focus:ring-sky-500"
                      />
                      <span className={cn('px-2 py-0.5 rounded text-[10px] font-medium', FILE_TYPE_COLORS[type])}>
                        {FILE_TYPE_LABELS[type] || type}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Date range filter */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    From date
                  </label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={e => setDateFrom(e.target.value)}
                    className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1">
                    To date
                  </label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={e => setDateTo(e.target.value)}
                    className="w-full h-10 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60"
                  />
                </div>
              </div>

              {/* Merge filter */}
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showOnlyMerges}
                  onChange={e => setShowOnlyMerges(e.target.checked)}
                  className="rounded border-zinc-700 text-sky-500 focus:ring-sky-500"
                />
                <span className="text-sm text-zinc-300">Show only merge commits</span>
              </label>
            </div>
          )}

          {/* Active filter chips */}
          {hasActiveFilters && (
            <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-800/40">
              <span className="text-xs text-zinc-500">Active:</span>
              {messageSearch && (
                <span className="px-2 py-1 text-xs rounded-full bg-zinc-800 border border-zinc-700 text-zinc-300 flex items-center gap-1">
                  &ldquo; {messageSearch} &rdquo;
                  <button onClick={() => setMessageSearch('')} className="hover:text-zinc-100">✕</button>
                </span>
              )}
              {authorFilter.map(a => (
                <span key={a} className="px-2 py-1 text-xs rounded-full bg-zinc-800 border border-zinc-700 text-zinc-300 flex items-center gap-1">
                  {a}
                  <button onClick={() => setAuthorFilter(prev => prev.filter(x => x !== a))} className="hover:text-zinc-100">✕</button>
                </span>
              ))}
              {fileTypeFilter.map(t => (
                <span key={t} className="px-2 py-1 text-xs rounded-full bg-zinc-800 border border-zinc-700 text-zinc-300 flex items-center gap-1">
                  {FILE_TYPE_LABELS[t] || t}
                  <button onClick={() => setFileTypeFilter(prev => prev.filter(x => x !== t))} className="hover:text-zinc-100">✕</button>
                </span>
              ))}
              {dateFrom && (
                <span className="px-2 py-1 text-xs rounded-full bg-zinc-800 border border-zinc-700 text-zinc-300 flex items-center gap-1">
                  From: {dateFrom}
                  <button onClick={() => setDateFrom('')} className="hover:text-zinc-100">✕</button>
                </span>
              )}
              {dateTo && (
                <span className="px-2 py-1 text-xs rounded-full bg-zinc-800 border border-zinc-700 text-zinc-300 flex items-center gap-1">
                  To: {dateTo}
                  <button onClick={() => setDateTo('')} className="hover:text-zinc-100">✕</button>
                </span>
              )}
              {showOnlyMerges && (
                <span className="px-2 py-1 text-xs rounded-full bg-zinc-800 border border-zinc-700 text-zinc-300 flex items-center gap-1">
                  Merges only
                  <button onClick={() => setShowOnlyMerges(false)} className="hover:text-zinc-100">✕</button>
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}