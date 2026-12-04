/** @license Copyright (c) 2024 Commit Replay Authors */

// Deterministic chapterization of a commit history.
//
// Given an ordered list of commits (as produced by Git.log, oldest→newest or
// newest→oldest), split the history into chapters using three boundary rules:
//
//   1. TIME GAP      — a gap of `gapHours` between consecutive commits
//   2. SIZE          — a chapter reaches `maxCommits` commits or
//                      `maxChanges` total changed lines
//   3. MERGE / TAG   — merge commits and tagged releases close the chapter
//
// The same input always produces the same chapters: no randomness, no AI,
// no wall-clock dependence. Titles are derived from conventional-commit
// scopes and changed-file paths.

import type { GitCommit } from '@commit-replay/git';
import { dominantTopic, dominantType, humanize, parseConventionalSubject } from './topics.ts';

export interface ChapterOptions {
  /** Hours between commits that force a new chapter. Default 48. */
  gapHours?: number;
  /** Maximum commits per chapter. Default 12. */
  maxCommits?: number;
  /** Maximum total changed lines per chapter. Default 400. */
  maxChanges?: number;
  /** Close the current chapter after a merge commit. Default true. */
  splitOnMerge?: boolean;
  /** Close the current chapter after tagged release commits (shas). */
  releaseShas?: ReadonlySet<string>;
}

export interface PlannedChapter {
  order: number;
  title: string;
  description: string;
  startSha: string;
  endSha: string;
  commitShas: string[];
  commitCount: number;
  stats: {
    additions: number;
    deletions: number;
    filesTouched: number;
    authors: string[];
    startedAt: string;
    endedAt: string;
  };
}

const TYPE_TITLES: Record<string, string> = {
  feat: 'Features',
  fix: 'Fixes',
  perf: 'Performance',
  refactor: 'Refactoring',
  docs: 'Documentation',
  test: 'Testing',
  ci: 'CI & tooling',
  build: 'Build system',
  style: 'Style',
  chore: 'Maintenance',
  other: 'Changes',
};

const DEFAULTS: Required<ChapterOptions> = {
  gapHours: 48,
  maxCommits: 12,
  maxChanges: 400,
  splitOnMerge: true,
  releaseShas: new Set(),
};

export function chapterize(commits: readonly GitCommit[], options: ChapterOptions = {}): PlannedChapter[] {
  const opts: Required<ChapterOptions> = {
    ...DEFAULTS,
    ...options,
  };

  if (commits.length === 0) return [];

  // Work oldest → newest regardless of input order.
  const ordered = [...commits].sort((a, b) => a.committerDate.getTime() - b.committerDate.getTime());

  /** Groups of commit indices, each becoming one chapter. */
  const groups: number[][] = [];
  let current: number[] = [];
  let currentChanges = 0;

  const flush = () => {
    if (current.length > 0) groups.push(current);
    current = [];
    currentChanges = 0;
  };

  for (let i = 0; i < ordered.length; i++) {
    const commit = ordered[i]!;
    const prev = current.length > 0 ? ordered[current[current.length - 1]!] : undefined;

    // Boundary rules that START a new chapter before adding this commit:
    const gap = prev ? commit.committerDate.getTime() - prev.committerDate.getTime() : 0;
    const gapExceeded = prev && gap > opts.gapHours * 3_600_000;
    const sizeExceeded = current.length >= opts.maxCommits || currentChanges >= opts.maxChanges;
    if (prev && (gapExceeded || sizeExceeded)) flush();

    current.push(i);
    currentChanges += commit.files.reduce((sum, f) => sum + f.changes, 0);

    // Boundary rules that CLOSE the chapter after adding this commit:
    const isMerge = commit.parentIds.length >= 2;
    const isRelease = opts.releaseShas.has(commit.sha);
    if ((opts.splitOnMerge && isMerge) || isRelease) flush();
  }
  flush();

  return groups.map((group, idx) => describeChapter(group.map((i) => ordered[i]!), idx));
}

function describeChapter(commits: readonly GitCommit[], order: number): PlannedChapter {  const first = commits[0]!;
  const last = commits[commits.length - 1]!;

  const additions = commits.reduce((s, c) => s + c.files.reduce((x, f) => x + f.additions, 0), 0);
  const deletions = commits.reduce((s, c) => s + c.files.reduce((x, f) => x + f.deletions, 0), 0);
  const files = new Set<string>();
  for (const c of commits) for (const f of c.files) files.add(f.path);
  const authors = [...new Set(commits.map((c) => c.authorName))];

  const topic = dominantTopic(commits);
  const type = dominantType(commits);
  const title = buildTitle(topic.label, type, commits);

  const parts = [
    `${commits.length} commit${commits.length === 1 ? '' : 's'}`,
    `${files.size} file${files.size === 1 ? '' : 's'}`,
    `+${additions}/−${deletions}`,
  ];
  if (authors.length > 1) parts.push(`by ${authors.slice(0, 3).join(', ')}${authors.length > 3 ? ` +${authors.length - 3}` : ''}`);
  const description = parts.join(' · ');

  return {
    order,
    title,
    description,
    startSha: first.sha,
    endSha: last.sha,
    commitShas: commits.map((c) => c.sha),
    commitCount: commits.length,
    stats: {
      additions,
      deletions,
      filesTouched: files.size,
      authors,
      startedAt: first.committerDate.toISOString(),
      endedAt: last.committerDate.toISOString(),
    },
  };
}

export function buildTitle(topicLabel: string, type: string, commits: readonly GitCommit[]): string {
  // Single-commit chapters: use the commit's own subject (nice for tails).
  if (commits.length === 1) {
    const parsed = parseConventionalSubject(commits[0]!.message);
    const subject = parsed.subject || parsed.scope || 'Change';
    return capitalizeFirst(subject.length > 60 ? subject.slice(0, 57) + '…' : subject);
  }
  // Multi-commit chapters: "<Topic> <TypeTitle>", e.g. "Auth Features".
  const typeTitle = TYPE_TITLES[type] ?? 'Changes';
  const label = topicLabel === 'Changes' ? '' : topicLabel;
  return humanize(label ? `${label} ${typeTitle.toLowerCase()}` : typeTitle);
}

function capitalizeFirst(s: string): string {
  return s.length === 0 ? s : s[0]!.toUpperCase() + s.slice(1);
}
