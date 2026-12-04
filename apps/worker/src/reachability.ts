/** @license Copyright (c) 2024 Commit Replay Authors */

// Graph reachability over an in-memory commit map.
// Used to attach the right commits to each branch (the BranchCommits m2m)
// without re-running `git log` per branch.

import type { GitCommit } from '@commit-replay/git';

/** sha → commit lookup for a set of commits. */
export function indexBySha(commits: readonly GitCommit[]): Map<string, GitCommit> {
  return new Map(commits.map((c) => [c.sha, c]));
}

/**
 * All SHAs reachable from `head` (inclusive) following first and second
 * parents. Returns the empty set when the head itself is unknown.
 */
export function reachableFrom(head: string, bySha: Map<string, GitCommit>): Set<string> {
  const seen = new Set<string>();
  const stack = [head];
  while (stack.length > 0) {
    const sha = stack.pop();
    if (!sha || seen.has(sha)) continue;
    const commit = bySha.get(sha);
    if (!commit) continue; // shallow/partial graph: stop at unknown SHAs
    seen.add(sha);
    for (const parent of commit.parentIds) stack.push(parent);
  }
  return seen;
}

/**
 * For every branch head, the set of reachable SHAs. Branches whose head is
 * not in the graph are skipped (e.g. remote refs pruned between listing and
 * logging).
 */
export function branchCommits(
  heads: readonly { name: string; sha: string }[],
  bySha: Map<string, GitCommit>,
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const { name, sha } of heads) {
    const reach = reachableFrom(sha, bySha);
    if (reach.size > 0) result.set(name, reach);
  }
  return result;
}
