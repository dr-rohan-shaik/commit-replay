// Runtime test for the git engine against the sandbox fixture repository.
import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import { Git } from '../src/index.js';

const fixture = resolve(import.meta.dirname, '../../../fixtures/sandbox');

describe('@commit-replay/git engine', () => {
  it('reads HEAD, commits, branches, tags, and diffs from the sandbox fixture', async () => {
    const head = await Git.revParse(fixture, 'HEAD');
    expect(head).toMatch(/^[a-f0-9]{40}$/);

    const commits = await Git.log(fixture);
    expect(commits.length).toBeGreaterThanOrEqual(5);
    expect(commits.some((c) => c.parentIds.length >= 2)).toBe(true);
    expect(commits.some((c) => c.files.length > 0)).toBe(true);
    expect(commits.find((c) => Number.isNaN(c.authorDate.getTime()))).toBeUndefined();

    const branches = await Git.branchList(fixture);
    expect(branches.some((b) => b.name === 'master')).toBe(true);

    const tags = await Git.tagList(fixture);
    expect(tags.some((t) => t.name === 'v1.0.0')).toBe(true);

    const newest = commits[0];
    expect(newest?.parentIds[0]).toBeDefined();
    const diff = await Git.diff(fixture, newest!.parentIds[0]!, newest!.sha);
    expect(diff.length).toBeGreaterThan(0);
  });
});
