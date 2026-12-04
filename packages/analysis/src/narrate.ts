/** @license Copyright (c) 2024 Commit Replay Authors */

// Template-based chapter narration.
//
// Deterministic, no AI required: builds a spoken-style walkthrough of a
// chapter from its commit list. An AI layer may later *replace* the output
// of this function (same interface), keeping the pipeline offline-capable.

import type { GitCommit } from '@commit-replay/git';
import { parseConventionalSubject } from './topics.ts';
import type { PlannedChapter } from './chapterize.ts';

export interface NarrationOptions {
  /** Repository name shown in the opening sentence. */
  repositoryName?: string;
  /** Omit the opening sentence (e.g. for mid-story snippets). */
  skipIntro?: boolean;
}

export function narrate(chapter: PlannedChapter, commits: readonly GitCommit[], opts: NarrationOptions = {}): string {
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const ordered = chapter.commitShas
    .map((sha) => bySha.get(sha))
    .filter((c): c is GitCommit => c !== undefined);

  if (ordered.length === 0) return '';

  const sentences: string[] = [];

  if (!opts.skipIntro) {
    const repo = opts.repositoryName ? ` on ${opts.repositoryName}` : '';
    const span = formatSpan(chapter.stats.startedAt, chapter.stats.endedAt);
    sentences.push(`This chapter covers ${chapter.commitCount} commit${plural(chapter.commitCount)}${repo}, ${span}.`);
  }

  // Highlight the most significant commits (largest change volume).
  const significant = [...ordered]
    .map((c) => ({ commit: c, changes: c.files.reduce((s, f) => s + f.changes, 0) }))
    .sort((a, b) => b.changes - a.changes)
    .slice(0, 3)
    .filter((x) => x.changes > 0)
    .map((x) => x.commit);

  for (const commit of significant) {
    const parsed = parseConventionalSubject(commit.message);
    const what = parsed.subject || (commit.message.split('\n')[0] ?? '');
    const files = commit.files.length;
    const detail = describeFiles(commit.files.map((f) => f.path));
    const lead = leadFor(parsed.type);
    sentences.push(
      `${lead} ${lowerFirst(what)}${detail ? ` — touching ${detail}` : ''} (${files} file${plural(files)}).`,
    );
  }

  // Notable authors beyond the first.
  const authors = chapter.stats.authors;
  if (authors.length > 1) {
    sentences.push(`Contributors here: ${authors.slice(0, 4).join(', ')}.`);
  }

  // Merge boundary.
  const merge = ordered.find((c) => c.parentIds.length >= 2);
  if (merge) {
    sentences.push(`The chapter ends with a merge (${short(merge.sha)}), folding this line of work into the main history.`);
  }

  const net = chapter.stats.additions - chapter.stats.deletions;
  if (chapter.stats.additions + chapter.stats.deletions > 0) {
    sentences.push(
      `Net effect: ${chapter.stats.additions} line${plural(chapter.stats.additions)} added, ${chapter.stats.deletions} removed (${net >= 0 ? '+' : ''}${net} overall).`,
    );
  }

  return sentences.join(' ');
}

function leadFor(type: string): string {
  switch (type) {
    case 'feat':
      return 'This chunk introduces';
    case 'fix':
      return 'Then a fix:';
    case 'refactor':
      return 'Next, a refactor:';
    case 'perf':
      return 'A performance win:';
    case 'docs':
      return 'Documentation update:';
    case 'test':
      return 'Test coverage:';
    case 'chore':
    case 'build':
    case 'ci':
      return 'Housekeeping:';
    default:
      return 'Also:';
  }
}

function describeFiles(paths: readonly string[]): string {
  // Skip container dirs ("src", "lib", …) and name the meaningful ones.
  const container = new Set(['src', 'lib', 'app', 'packages', 'components', 'modules', 'test', 'tests', '__tests__', 'docs', 'bin', 'scripts']);
  const dirs = new Set<string>();
  for (const p of paths) {
    const parts = p.split('/');
    let d = parts[0] ?? '';
    if (container.has(d.toLowerCase()) && parts.length > 1) d = parts[1] ?? d;
    if (d) dirs.add(d);
  }
  const names = [...dirs].slice(0, 3);
  if (names.length === 0) return '';
  return names.join(', ');
}

function formatSpan(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const dayMs = 86_400_000;
  const sameDay = start.toDateString() === end.toDateString();
  if (sameDay) return `all on ${formatDate(start)}`;
  const days = Math.round((end.getTime() - start.getTime()) / dayMs);
  if (days <= 1) return `from ${formatDate(start)} to ${formatDate(end)}`;
  return `${formatDate(start)} through ${formatDate(end)} (${days} days)`;
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function plural(n: number): string {
  return n === 1 ? '' : 's';
}

function short(sha: string): string {
  return sha.slice(0, 7);
}

function lowerFirst(s: string): string {
  return s.length === 0 ? s : s[0]!.toLowerCase() + s.slice(1);
}
