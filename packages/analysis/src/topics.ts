/** @license Copyright (c) 2024 Commit Replay Authors */

// Conventional-commit parsing and topic extraction from changed file paths.
// Used to title and describe chapters deterministically.

import type { GitCommit } from '@commit-replay/git';

export type CommitType = 'feat' | 'fix' | 'chore' | 'docs' | 'test' | 'refactor' | 'style' | 'perf' | 'ci' | 'build' | 'other';

const TYPE_ORDER: CommitType[] = [
  'feat', 'fix', 'perf', 'refactor', 'docs', 'test', 'ci', 'build', 'style', 'chore',
];

/** Parse a conventional-commit subject: `feat(scope): subject` / `fix: subject`. */
export function parseConventionalSubject(message: string): {
  type: CommitType;
  scope?: string;
  subject: string;
} {
  const m = /^(feat|fix|chore|docs|test|refactor|style|perf|ci|build)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i.exec(
    message.trim(),
  );
  if (m) {
    return {
      type: m[1]!.toLowerCase() as CommitType,
      scope: m[2]?.trim() || undefined,
      subject: (m[4] ?? '').trim(),
    };
  }
  // Merge commits: "Merge branch 'x'" / "Merge pull request #N from ..."
  if (/^merge\b/i.test(message.trim())) return { type: 'other', subject: message.trim() };
  return { type: 'other', subject: message.trim() };
}

/** Derive a stable human topic label from a repo-relative path. */
export function pathTopic(path: string): string {
  const parts = path.split('/');
  // Skip well-known container directories to find the meaningful one.
  const skip = new Set(['src', 'lib', 'app', 'packages', 'components', 'modules', 'tests', 'test', '__tests__', 'docs', 'bin', 'scripts']);
  for (const part of parts.slice(0, -1)) {
    const clean = part.replace(/[^a-z0-9-_.]/gi, '');
    if (clean && !skip.has(clean.toLowerCase())) return humanize(clean);
  }
  // Fall back to the file name without extension.
  const file = parts[parts.length - 1] ?? '';
  return humanize(file.replace(/\.[a-z0-9]+$/i, ''));
}

export function humanize(s: string): string {
  return s
    .replace(/[-_.]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Pick the dominant topic across a set of commits: the most frequent
 * conventional scope, then the most frequent path topic, weighted by the
 * number of changed files per commit.
 */
export function dominantTopic(commits: readonly GitCommit[]): { label: string; kind: 'scope' | 'path' | 'mixed' } {
  const scopeCounts = new Map<string, number>();
  const pathCounts = new Map<string, number>();

  for (const c of commits) {
    const parsed = parseConventionalSubject(c.message);
    if (parsed.scope) {
      scopeCounts.set(parsed.scope.toLowerCase(), (scopeCounts.get(parsed.scope.toLowerCase()) ?? 0) + 1);
    }
    for (const file of c.files) {
      const topic = pathTopic(file.path);
      if (topic) pathCounts.set(topic, (pathCounts.get(topic) ?? 0) + 1);
    }
  }

  const topScope = maxEntry(scopeCounts);
  const topPath = maxEntry(pathCounts);

  if (topScope && topPath && topScope[1] >= topPath[1]) return { label: humanize(topScope[0]), kind: 'scope' };
  if (topScope) return { label: humanize(topScope[0]), kind: 'scope' };
  if (topPath) return { label: topPath[0], kind: 'path' };
  return { label: 'Changes', kind: 'mixed' };
}

/** Dominant commit type across a chapter, by conventional precedence. */
export function dominantType(commits: readonly GitCommit[]): CommitType {
  const counts = new Map<CommitType, number>();
  for (const c of commits) {
    const t = parseConventionalSubject(c.message).type;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  let best: CommitType = 'other';
  let bestCount = 0;
  for (const t of TYPE_ORDER) {
    const n = counts.get(t) ?? 0;
    if (n > bestCount) {
      best = t;
      bestCount = n;
    }
  }
  return best;
}

function maxEntry(map: Map<string, number>): [string, number] | undefined {
  let best: [string, number] | undefined;
  for (const [k, v] of map) {
    if (!best || v > best[1]) best = [k, v];
  }
  return best;
}
