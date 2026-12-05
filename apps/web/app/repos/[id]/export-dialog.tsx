'use client';

import { useState, useCallback, useEffect, useMemo } from 'react';
import { cn } from '@/lib/utils';
import type { Commit, Chapter, NarrationInfo } from './types';

interface ExportDialogProps {
  chapters: Chapter[];
  repoId: string;
  repoName: string;
  repoOwner: string;
  isOpen: boolean;
  onClose: () => void;
  className?: string;
}

const STATUS_ICONS: Record<string, string> = {
  ADDED: '➕',
  MODIFIED: '✎',
  DELETED: '➖',
  RENAMED: '📝',
  COPIED: '📄',
};

interface CustomChapter {
  id: string;
  title: string;
  description: string;
  commitShas: string[];
  narration?: string;
}

interface ExportChapter {
  id: string;
  title: string;
  description: string;
  commitShas: string[];
  narration?: string;
}

function isCustomChapter(chapter: ExportChapter): chapter is CustomChapter {
  return chapter.id.startsWith('custom-');
}

function toExportChapter(chapter: Chapter): ExportChapter {
  return {
    id: chapter.id,
    title: chapter.title,
    description: chapter.description || '',
    commitShas: chapter.commits.map(c => c.sha),
    narration: chapter.narration?.content ?? undefined,
  };
}

export function ExportDialog({ 
  chapters, 
  repoId, 
  repoName, 
  repoOwner, 
  isOpen, 
  onClose,
  className 
}: ExportDialogProps) {
  const [exportFormat, setExportFormat] = useState<'html' | 'pdf' | 'markdown'>('html');
  const [includeNarration, setIncludeNarration] = useState(true);
  const [includeFileDetails, setIncludeFileDetails] = useState(true);
  const [includeTimeline, setIncludeTimeline] = useState(true);
  const [customChapters, setCustomChapters] = useState<CustomChapter[]>([]);
  const [useCustomChapters, setUseCustomChapters] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportUrl, setExportUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Initialize custom chapters from existing chapters
  useEffect(() => {
    if (chapters.length > 0 && customChapters.length === 0) {
      const initial = chapters.map(c => toExportChapter(c));
      setCustomChapters(initial);
    }
  }, [chapters, customChapters.length]);

  // Get all commits for selection
  const allCommits = useCallback(() => {
    return chapters.flatMap(c => c.commits);
  }, [chapters]);

  // Flatten commits for custom chapter builder
  const availableCommits = allCommits();

  const handleAddCustomChapter = () => {
    setCustomChapters(prev => [...prev, {
      id: `custom-${Date.now()}`,
      title: `Chapter ${prev.length + 1}`,
      description: '',
      commitShas: [],
      narration: undefined,
    }]);
  };

  const handleRemoveCustomChapter = (id: string) => {
    setCustomChapters(prev => prev.filter(c => c.id !== id));
  };

  const handleCustomChapterChange = (id: string, field: keyof CustomChapter, value: any) => {
    setCustomChapters(prev => prev.map(c => c.id === id ? { ...c, [field]: value } : c));
  };

  const handleCommitToggle = (chapterId: string, commitSha: string) => {
    setCustomChapters(prev => prev.map(c => {
      if (c.id !== chapterId) return c;
      const hasCommit = c.commitShas.includes(commitSha);
      return {
        ...c,
        commitShas: hasCommit 
          ? c.commitShas.filter(s => s !== commitSha)
          : [...c.commitShas, commitSha],
      };
    }));
  };

  const handleReorderChapters = (fromIndex: number, toIndex: number) => {
    setCustomChapters(prev => {
      const next = [...prev];
      const [removed] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, removed);
      return next;
    });
  };

  const moveChapterUp = (index: number) => {
    if (index > 0) handleReorderChapters(index, index - 1);
  };

  const moveChapterDown = (index: number) => {
    if (index < customChapters.length - 1) handleReorderChapters(index, index + 1);
  };

  const chaptersToExport = useMemo(() => {
    if (useCustomChapters) return customChapters;
    return chapters.map(toExportChapter);
  }, [chapters, customChapters, useCustomChapters]);

  const commitsMap = useMemo(() => {
    return new Map(availableCommits.map(c => [c.sha, c]));
  }, [availableCommits]);

  const generateHTML = useCallback((): string => {
    const chaptersToUse = chaptersToExport;

    let html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${repoOwner}/${repoName} - Commit Replay</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #e4e4e7; background: #09090b; padding: 2rem; }
    .container { max-width: 900px; margin: 0 auto; }
    header { text-align: center; margin-bottom: 3rem; padding-bottom: 2rem; border-bottom: 1px solid #27272a; }
    h1 { font-size: 2.5rem; font-weight: 700; margin-bottom: 1rem; }
    h1 .repo { font-family: 'SF Mono', 'Fira Code', monospace; color: #38bdf8; }
    .meta { color: #71717a; font-size: 0.95rem; }
    .chapter { margin-bottom: 3rem; padding: 1.5rem; border: 1px solid #27272a; border-radius: 0.75rem; background: #18181b; }
    .chapter-header { display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: 1rem; gap: 1rem; }
    .chapter-number { font-family: 'SF Mono', 'Fira Code', monospace; font-size: 1.5rem; color: #38bdf8; font-weight: 600; }
    .chapter-title { font-size: 1.5rem; font-weight: 600; flex: 1; }
    .chapter-description { color: #a1a1aa; margin-top: 0.5rem; }
    .narration { border-left: 3px solid #0ea5e9; padding-left: 1rem; margin: 1rem 0; background: rgba(14, 165, 233, 0.1); border-radius: 0 0.5rem 0.5rem 0; }
    .narration-label { font-size: 0.7rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: #38bdf8; margin-bottom: 0.5rem; }
    .commits-list { margin-top: 1.5rem; }
    .commit { padding: 1rem; border: 1px solid #27272a; border-radius: 0.5rem; margin-bottom: 0.75rem; background: #09090b; transition: border-color 0.2s; }
    .commit:hover { border-color: #3f3f46; }
    .commit-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; margin-bottom: 0.5rem; }
    .commit-message { font-weight: 500; color: #fafafa; }
    .commit-meta { display: flex; gap: 1rem; font-size: 0.8rem; color: #71717a; }
    .commit-stats { display: flex; gap: 1rem; font-family: 'SF Mono', 'Fira Code', monospace; font-size: 0.8rem; }
    .stat-add { color: #4ade80; }
    .stat-del { color: #f87171; }
    .files-list { margin-top: 0.75rem; padding-left: 1rem; border-left: 2px solid #27272a; }
    .file-item { display: flex; align-items: center; gap: 0.5rem; font-size: 0.8rem; margin-bottom: 0.25rem; }
    .file-path { font-family: 'SF Mono', 'Fira Code', monospace; color: #e4e4e7; }
    .file-stats { font-family: 'SF Mono', 'Fira Code', monospace; color: #71717a; }
    .status-added { color: #4ade80; }
    .status-modified { color: #38bdf8; }
    .status-deleted { color: #f87171; }
    .status-renamed { color: #fbbf24; }
    .status-copied { color: #a855f7; }
    .timeline { display: flex; gap: 1rem; margin: 2rem 0; overflow-x: auto; padding-bottom: 1rem; }
    .timeline-item { flex: 0 0 auto; text-align: center; min-width: 100px; }
    .timeline-dot { width: 12px; height: 12px; border-radius: 50%; background: #38bdf8; margin: 0 auto 0.5rem; }
    .timeline-label { font-size: 0.7rem; color: #71717a; }
    .footer { text-align: center; padding-top: 2rem; border-top: 1px solid #27272a; color: #71717a; font-size: 0.85rem; }
    .footer a { color: #38bdf8; }
    @media print {
      body { background: white; color: #18181b; }
      .chapter { border-color: #e4e4e7; background: #fafafa; }
      .commit { border-color: #e4e4e7; background: white; }
      .narration { background: #eff6ff; border-left-color: #2563eb; }
      .timeline-dot { background: #2563eb; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1><span class="repo">${repoOwner}/${repoName}</span> <span style="font-size: 1.5rem; font-weight: 400; color: #71717a;">— Commit Replay</span></h1>
      <div class="meta">Generated on ${new Date().toLocaleString()} · ${chaptersToUse.length} chapter${chaptersToUse.length !== 1 ? 's' : ''} · ${availableCommits.length} commit${availableCommits.length !== 1 ? 's' : ''}</div>
    </header>

    ${includeTimeline ? `
    <div class="timeline">
      ${chaptersToUse.map((chapter, i) => {
        const firstCommit = chapter.commitShas[0] ? commitsMap.get(chapter.commitShas[0]) : null;
        const date = firstCommit ? new Date(firstCommit.authorDate).toLocaleDateString() : '';
        return `<div class="timeline-item"><div class="timeline-dot"></div><div class="timeline-label">${i + 1}. ${chapter.title}</div><div class="timeline-label">${date}</div></div>`;
      }).join('')}
    </div>
    ` : ''}

    ${chaptersToUse.map((chapter, chapterIndex) => {
      const chapterCommits = chapter.commitShas
        .map(sha => commitsMap.get(sha))
        .filter((c): c is typeof availableCommits[0] => c !== undefined);

      const narrationText = chapter.narration?.replace(/\n/g, '<br>') || '';

      return `
      <article class="chapter">
        <header class="chapter-header">
          <div>
            <span class="chapter-number">${String(chapterIndex + 1).padStart(2, '0')}</span>
            <h2 class="chapter-title">${chapter.title}</h2>
            ${chapter.description ? `<p class="chapter-description">${chapter.description}</p>` : ''}
          </div>
        </header>

        ${includeNarration && chapter.narration ? `
        <div class="narration">
          <div class="narration-label">Story Narrative</div>
          <p>${narrationText}</p>
        </div>
        ` : ''}

        <div class="commits-list">
          ${chapterCommits.map(commit => `
          <div class="commit">
            <div class="commit-header">
              <p class="commit-message">${commit.message.split('\n')[0]}</p>
              <div class="commit-stats">
                ${commit.insertions > 0 ? `<span class="stat-add">+${commit.insertions}</span>` : ''}
                ${commit.deletions > 0 ? `<span class="stat-del">−${commit.deletions}</span>` : ''}
              </div>
            </div>
            <div class="commit-meta">
              <span>${commit.authorName}</span>
              <span>${new Date(commit.authorDate).toLocaleString()}</span>
              ${commit.isMerge ? '<span style="color: #a855f7;">⎇ merge</span>' : ''}
            </div>
            ${includeFileDetails && commit.changedFiles && commit.changedFiles.length > 0 ? `
            <div class="files-list">
              ${commit.changedFiles.map(f => `
              <div class="file-item">
                <span class="status-${f.status.toLowerCase()}">${STATUS_ICONS[f.status] || ''}</span>
                <span class="file-path">${f.path}</span>
                <span class="file-stats">(+${f.additions} / −${f.deletions})</span>
              </div>
              `).join('')}
            </div>
            ` : ''}
          </div>
          `).join('')}
        </div>
      </article>
      `;
    }).join('')}

    <footer class="footer">
      <p>Generated by <a href="https://github.com/dr-rohan-shaik/commit-replay" target="_blank">Commit Replay</a> — AI-narrated Git history stories</p>
    </footer>
  </div>
</body>
</html>`;

    return html;
  }, [repoOwner, repoName, chaptersToExport, availableCommits, commitsMap, includeNarration, includeFileDetails, includeTimeline]);

  const generateMarkdown = useCallback((): string => {
    const chaptersToUse = chaptersToExport;

    let md = `# ${repoOwner}/${repoName} — Commit Replay\n\n`;
    md += `*Generated on ${new Date().toLocaleString()} · ${chaptersToUse.length} chapter${chaptersToUse.length !== 1 ? 's' : ''} · ${availableCommits.length} commit${availableCommits.length !== 1 ? 's' : ''}*\n\n`;
    md += `---\n\n`;

    chaptersToUse.forEach((chapter, chapterIndex) => {
      const chapterCommits = chapter.commitShas
        .map(sha => commitsMap.get(sha))
        .filter((c): c is typeof availableCommits[0] => c !== undefined);

      md += `## Chapter ${chapterIndex + 1}: ${chapter.title}\n\n`;
      if (chapter.description) md += `> ${chapter.description}\n\n`;
      
      if (includeNarration && chapter.narration) {
        md += `### Story Narrative\n\n${chapter.narration}\n\n`;
      }

      md += `### Commits (${chapterCommits.length})\n\n`;
      chapterCommits.forEach(commit => {
        md += `#### ${commit.sha.slice(0, 7)} — ${commit.message.split('\n')[0]}\n\n`;
        md += `- **Author:** ${commit.authorName}\n`;
        md += `- **Date:** ${new Date(commit.authorDate).toLocaleString()}\n`;
        md += `- **Changes:** +${commit.insertions} / −${commit.deletions} (${commit.filesChanged} files)\n`;
        if (commit.isMerge) md += `- **Type:** Merge commit\n`;
        
        if (includeFileDetails && commit.changedFiles && commit.changedFiles.length > 0) {
          md += `- **Files:**\n`;
          commit.changedFiles.forEach(f => {
            const icon = STATUS_ICONS[f.status] || '';
            md += `  - ${icon} ${f.path} (+${f.additions} / −${f.deletions})\n`;
          });
        }
        md += `\n`;
      });
      md += `---\n\n`;
    });

    md += `*Generated by [Commit Replay](https://github.com/dr-rohan-shaik/commit-replay) — AI-narrated Git history stories*`;

    return md;
  }, [repoOwner, repoName, chaptersToExport, availableCommits, commitsMap, includeNarration, includeFileDetails]);

  const handleExport = async () => {
    setIsExporting(true);
    setError(null);
    setExportUrl(null);

    try {
      if (exportFormat === 'html') {
        const html = generateHTML();
        const blob = new Blob([html], { type: 'text/html' });
        const url = URL.createObjectURL(blob);
        setExportUrl(url);
        
        // Auto-download
        const a = document.createElement('a');
        a.href = url;
        a.download = `${repoOwner}-${repoName}-replay-${Date.now()}.html`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else if (exportFormat === 'markdown') {
        const md = generateMarkdown();
        const blob = new Blob([md], { type: 'text/markdown' });
        const url = URL.createObjectURL(blob);
        setExportUrl(url);
        
        const a = document.createElement('a');
        a.href = url;
        a.download = `${repoOwner}-${repoName}-replay-${Date.now()}.md`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else if (exportFormat === 'pdf') {
        // For PDF, we generate HTML and use browser print
        const html = generateHTML();
        const printWindow = window.open('', '_blank');
        if (printWindow) {
          printWindow.document.write(html);
          printWindow.document.close();
          printWindow.onload = () => {
            printWindow.print();
            setTimeout(() => printWindow.close(), 1000);
          };
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setIsExporting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 animate-fade-in"
         onClick={onClose}
         role="dialog"
         aria-modal="true"
         aria-labelledby="export-title">
      <div className="w-full max-w-4xl max-h-[90vh] overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 animate-slide-up"
           onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-zinc-800">
          <h2 id="export-title" className="text-lg font-semibold text-zinc-100">Export Replay</h2>
          <button
            onClick={onClose}
            className="p-1 rounded text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 transition"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* Content */}
        <div className="p-4 overflow-y-auto max-h-[calc(90vh-140px)]">
          {/* Format selection */}
          <div className="mb-6">
            <label className="block text-xs font-medium text-zinc-400 mb-3">Export Format</label>
            <div className="grid grid-cols-3 gap-2">
              {(['html', 'markdown', 'pdf'] as const).map(fmt => (
                <button
                  key={fmt}
                  onClick={() => setExportFormat(fmt)}
                  className={cn(
                    'p-4 rounded-lg border text-center transition',
                    exportFormat === fmt
                      ? 'border-sky-500/50 bg-sky-500/10 text-sky-400'
                      : 'border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:bg-zinc-800/30'
                  )}
                >
                  <div className="text-2xl mb-1">
                    {fmt === 'html' && '🌐'}
                    {fmt === 'markdown' && '📝'}
                    {fmt === 'pdf' && '📄'}
                  </div>
                  <div className="font-medium capitalize">{fmt}</div>
                  <div className="text-xs text-zinc-500 mt-1">
                    {fmt === 'html' && 'Interactive, printable'}
                    {fmt === 'markdown' && 'Plain text, portable'}
                    {fmt === 'pdf' && 'Print to PDF'}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Options */}
          <div className="mb-6 space-y-3">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={includeNarration}
                onChange={e => setIncludeNarration(e.target.checked)}
                className="rounded border-zinc-700 text-sky-500 focus:ring-sky-500"
              />
              <span className="text-sm text-zinc-300">Include AI narrations</span>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={includeFileDetails}
                onChange={e => setIncludeFileDetails(e.target.checked)}
                className="rounded border-zinc-700 text-sky-500 focus:ring-sky-500"
              />
              <span className="text-sm text-zinc-300">Include file change details</span>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={includeTimeline}
                onChange={e => setIncludeTimeline(e.target.checked)}
                className="rounded border-zinc-700 text-sky-500 focus:ring-sky-500"
              />
              <span className="text-sm text-zinc-300">Include chapter timeline</span>
            </label>
          </div>

          {/* Custom chapters */}
          <div className="mb-6">
            <label className="flex items-center gap-3 cursor-pointer mb-4">
              <input
                type="checkbox"
                checked={useCustomChapters}
                onChange={e => setUseCustomChapters(e.target.checked)}
                className="rounded border-zinc-700 text-sky-500 focus:ring-sky-500"
              />
              <span className="text-sm font-medium text-zinc-300">Custom chapters & ordering</span>
            </label>

            {useCustomChapters && (
              <div className="space-y-4">
                {customChapters.map((customChapter, index) => (
                  <div key={customChapter.id} className="border border-zinc-800 rounded-lg bg-zinc-900/40 p-4">
                    <div className="flex items-start justify-between gap-4 mb-3">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <span className="text-lg font-mono text-sky-400 shrink-0">{String(index + 1).padStart(2, '0')}</span>
                        <div className="flex-1 min-w-0 space-y-2">
                          <input
                            type="text"
                            value={customChapter.title}
                            onChange={e => handleCustomChapterChange(customChapter.id, 'title', e.target.value)}
                            placeholder="Chapter title"
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60"
                          />
                          <textarea
                            value={customChapter.description}
                            onChange={e => handleCustomChapterChange(customChapter.id, 'description', e.target.value)}
                            placeholder="Chapter description (optional)"
                            rows={2}
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-2 text-sm text-zinc-200 outline-none transition placeholder:text-zinc-500 focus:border-sky-500/50 focus:bg-zinc-900/60 resize-y"
                          />
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => moveChapterUp(index)}
                            disabled={index === 0}
                            className="p-1.5 rounded text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 disabled:opacity-30 transition"
                            title="Move up"
                          >
                            ▲
                          </button>
                          <button
                            onClick={() => moveChapterDown(index)}
                            disabled={index === customChapters.length - 1}
                            className="p-1.5 rounded text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 disabled:opacity-30 transition"
                            title="Move down"
                          >
                            ▼
                          </button>
                          <button
                            onClick={() => handleRemoveCustomChapter(customChapter.id)}
                            className="p-1.5 rounded text-zinc-500 hover:text-red-400 hover:bg-zinc-800 transition"
                            title="Remove chapter"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Commit selector */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-zinc-400">
                          Commits ({customChapter.commitShas.length})
                        </span>
                        <button
                          onClick={() => handleCustomChapterChange(customChapter.id, 'commitShas', [...customChapter.commitShas, ...availableCommits.slice(0, 5).map(c => c.sha)])}
                          className="text-xs text-sky-400 hover:text-sky-300"
                        >
                          Add sample commits
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto">
                        {availableCommits.map(commit => {
                          const isSelected = customChapter.commitShas.includes(commit.sha);
                          const title = commit.message.split('\n')[0] ?? commit.message;
                          return (
                            <label
                              key={commit.sha}
                              className={cn(
                                'flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer transition',
                                isSelected
                                  ? 'bg-sky-500/10 border-sky-500/50 text-sky-400'
                                  : 'border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:bg-zinc-800/30'
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={e => handleCommitToggle(customChapter.id, commit.sha)}
                                className="rounded border-zinc-700 text-sky-500 focus:ring-sky-500"
                              />
                              <span className="font-mono text-[10px] text-zinc-500">{commit.sha.slice(0, 7)}</span>
                              <span className="truncate max-w-[200px]">{title}</span>
                              <span className="text-[10px] text-zinc-500">{commit.authorName}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}

                {customChapters.length === 0 && (
                  <div className="text-center py-8 text-zinc-500">
                    <p>No custom chapters yet. Click &ldquo;Add chapter&rdquo; to create one.</p>
                  </div>
                )}

                <button
                  onClick={handleAddCustomChapter}
                  className="w-full py-2 rounded-lg border border-zinc-800 bg-zinc-900/40 text-zinc-400 hover:text-sky-400 hover:border-zinc-700 transition"
                >
                  + Add Chapter
                </button>
              </div>
            )}
          </div>

          {/* Error */}
          {error && (
            <div className="mb-4 p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 text-sm">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 p-4 border-t border-zinc-800 bg-zinc-950/50">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm rounded-lg border border-zinc-800 bg-zinc-800/30 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700 transition"
          >
            Cancel
          </button>
          <button
            onClick={handleExport}
            disabled={isExporting}
            className="px-4 py-2 text-sm rounded-lg bg-sky-500/10 border border-sky-500/50 text-sky-400 hover:bg-sky-500/20 transition disabled:opacity-50 flex items-center gap-2"
          >
            {isExporting ? (
              <>
                <span className="animate-spin">⟳</span>
                Exporting...
              </>
            ) : (
              `Export as ${exportFormat.toUpperCase()}`
            )}
          </button>
        </div>
      </div>
    </div>
  );
}