// Unit tests for chapterize/topics/narrate — fully deterministic.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chapterize, buildTitle } from '../dist/chapterize.js';
import { parseConventionalSubject, dominantTopic, pathTopic } from '../dist/topics.js';
import { narrate } from '../dist/narrate.js';
import type { GitCommit, ChangedFileInfo } from '@commit-replay/git';

// ---- helpers ---------------------------------------------------------------

const BASE = Date.UTC(2024, 0, 15, 10, 0, 0);
let nextSha = 0;

function makeCommit(overrides: Partial<GitCommit> & { message?: string } = {}): GitCommit {
  const sha = `sha${String(nextSha++).padStart(5, '0')}${'f'.repeat(20)}`;
  const files: ChangedFileInfo[] = overrides.files ?? [];
  return {
    sha,
    shortSha: sha.slice(0, 7),
    message: overrides.message ?? 'chore: thing',
    authorName: overrides.authorName ?? 'Alice',
    authorEmail: overrides.authorEmail ?? 'alice@example.com',
    authorDate: overrides.authorDate ?? new Date(BASE),
    committerName: overrides.committerName ?? 'Alice',
    committerEmail: overrides.committerEmail ?? 'alice@example.com',
    committerDate: overrides.committerDate ?? overrides.authorDate ?? new Date(BASE),
    parentIds: overrides.parentIds ?? ['root'],
    files,
  };
}

function file(path: string, additions = 10, deletions = 0): ChangedFileInfo {
  return { path, status: 'M', additions, deletions, changes: additions + deletions, type: 'CODE' };
}

// ---- topics ----------------------------------------------------------------

describe('parseConventionalSubject', () => {
  test('parses type, scope, subject', () => {
    assert.deepEqual(parseConventionalSubject('feat(auth): add login'), {
      type: 'feat',
      scope: 'auth',
      subject: 'add login',
    });
  });

  test('breaking-change marker and case-insensitivity', () => {
    const r = parseConventionalSubject('FIX(api)!: drop v1 endpoints');
    assert.equal(r.type, 'fix');
    assert.equal(r.scope, 'api');
    assert.equal(r.subject, 'drop v1 endpoints');
  });

  test('non-conventional falls back to other', () => {
    const r = parseConventionalSubject('just some random commit');
    assert.equal(r.type, 'other');
    assert.equal(r.subject, 'just some random commit');
  });

  test('merge commits recognized', () => {
    assert.equal(parseConventionalSubject("Merge branch 'feature/x'").type, 'other');
  });
});

describe('pathTopic', () => {
  test('skips container directories', () => {
    assert.equal(pathTopic('src/auth/login.ts'), 'Auth');
  });

  test('uses top-level dir for nested files', () => {
    assert.equal(pathTopic('packages/git/src/index.ts'), 'Git');
  });

  test('falls back to file name', () => {
    assert.equal(pathTopic('README.md'), 'Readme');
  });
});

describe('dominantTopic', () => {
  test('prefers conventional scope', () => {
    const commits = [
      makeCommit({ message: 'feat(auth): a', files: [file('src/auth/a.ts')] }),
      makeCommit({ message: 'feat(auth): b', files: [file('src/auth/b.ts')] }),
      makeCommit({ message: 'feat(other): c', files: [file('src/other/c.ts')] }),
    ];
    assert.deepEqual(dominantTopic(commits), { label: 'Auth', kind: 'scope' });
  });

  test('falls back to path topic', () => {
    const commits = [makeCommit({ message: 'add stuff', files: [file('ui/button.tsx'), file('ui/input.tsx')] })];
    assert.equal(dominantTopic(commits).label, 'Ui');
  });
});

// ---- chapterize ------------------------------------------------------------

describe('chapterize', () => {
  test('empty input → no chapters', () => {
    assert.deepEqual(chapterize([]), []);
  });

  test('single commit → single chapter with commit subject as title', () => {
    const c = makeCommit({ message: 'feat: the very first feature', files: [file('src/x.ts', 30)] });
    const [ch] = chapterize([c]);
    assert.equal(ch!.commitCount, 1);
    assert.equal(ch!.title, 'The very first feature');
    assert.equal(ch!.startSha, c.sha);
    assert.equal(ch!.endSha, c.sha);
  });

  test('time gap splits chapters', () => {
    const day = 86_400_000;
    const c1 = makeCommit({ message: 'feat: day one', files: [file('day/one.ts')], committerDate: new Date(BASE) });
    const c2 = makeCommit({ message: 'feat: day one too', files: [file('day/two.ts')], committerDate: new Date(BASE + 1 * day) });
    const c3 = makeCommit({ message: 'feat: much later', committerDate: new Date(BASE + 10 * day) });
    const chapters = chapterize([c3, c1, c2], { gapHours: 48 }); // order shuffled on purpose
    assert.equal(chapters.length, 2);
    assert.equal(chapters[0]!.commitCount, 2);
    assert.equal(chapters[1]!.commitCount, 1);
    assert.equal(chapters[0]!.title, 'Day Features');
  });

  test('maxCommits splits chapters', () => {
    const commits = Array.from({ length: 5 }, (_, i) =>
      makeCommit({ message: `feat: change ${i}`, committerDate: new Date(BASE + i * 60_000) }),
    );
    const chapters = chapterize(commits, { maxCommits: 2, gapHours: 1e9 });
    assert.deepEqual(chapters.map((c) => c.commitCount), [2, 2, 1]);
  });

  test('maxChanges splits chapters', () => {
    const big = () => file('src/a.ts', 100, 50); // 150 changes each
    const commits = Array.from({ length: 4 }, (_, i) =>
      makeCommit({ message: `feat: bulk ${i}`, files: [big()], committerDate: new Date(BASE + i * 60_000) }),
    );
    const chapters = chapterize(commits, { maxChanges: 200, gapHours: 1e9, maxCommits: 1e9 });
    // Flush is lazy: a chapter may hold up to 2 commits before the next one
    // notices the budget is exceeded. 150 → 300 exceeded at commit 3 → [2,2].
    assert.deepEqual(chapters.map((c) => c.commitCount), [2, 2]);
    assert.equal(chapters.reduce((s, c) => s + c.commitCount, 0), 4);
  });

  test('merge commit closes a chapter', () => {
    const t = BASE + 60_000;
    const c1 = makeCommit({ message: 'feat: work', committerDate: new Date(t) });
    const c2 = makeCommit({ message: "Merge branch 'x'", parentIds: ['root', c1.sha], committerDate: new Date(t + 1) });
    const c3 = makeCommit({ message: 'feat: after merge', committerDate: new Date(t + 2) });
    const chapters = chapterize([c1, c2, c3], { splitOnMerge: true, gapHours: 1e9 });
    assert.equal(chapters.length, 2);
    assert.equal(chapters[0]!.endSha, c2.sha);
  });

  test('release SHAs close a chapter', () => {
    const c1 = makeCommit({ message: 'feat: a', committerDate: new Date(BASE) });
    const c2 = makeCommit({ message: 'chore: release 1.0', committerDate: new Date(BASE + 1) });
    const c3 = makeCommit({ message: 'feat: b', committerDate: new Date(BASE + 2) });
    const chapters = chapterize([c1, c2, c3], { releaseShas: new Set([c2.sha]), gapHours: 1e9 });
    assert.equal(chapters.length, 2);
    assert.equal(chapters[0]!.endSha, c2.sha);
  });

  test('stats aggregate correctly', () => {
    const c1 = makeCommit({ message: 'feat: x', files: [file('src/x.ts', 20, 5), file('src/y.ts', 3, 0)] });
    const c2 = makeCommit({ message: 'feat(auth): y', files: [file('src/auth/z.ts', 7, 2)], committerDate: new Date(BASE + 1) });
    const [ch] = chapterize([c1, c2]);
    assert.equal(ch!.stats.additions, 30);
    assert.equal(ch!.stats.deletions, 7);
    assert.equal(ch!.stats.filesTouched, 3);
    assert.deepEqual(ch!.stats.authors, ['Alice']);
  });

  test('multi-author chapters list authors', () => {
    const c1 = makeCommit({ message: 'feat: a', authorName: 'Alice' });
    const c2 = makeCommit({ message: 'feat: b', authorName: 'Bob', committerDate: new Date(BASE + 1) });
    const [ch] = chapterize([c1, c2]);
    assert.deepEqual(ch!.stats.authors.sort(), ['Alice', 'Bob']);
    assert.match(ch!.description, /by Alice, Bob/);
  });

  test('deterministic: same input → same output', () => {
    const commits = [
      makeCommit({ message: 'feat(auth): login flow', files: [file('src/auth/login.ts', 50)] }),
      makeCommit({ message: 'fix(auth): handle empty token', files: [file('src/auth/login.ts', 4, 2)], committerDate: new Date(BASE + 3_600_000) }),
      makeCommit({ message: "Merge branch 'dev'", parentIds: ['root', 'x'], committerDate: new Date(BASE + 7_200_000) }),
      makeCommit({ message: 'feat: dashboard', files: [file('src/dashboard/main.tsx', 120)], committerDate: new Date(BASE + 86_400_000 * 3) }),
    ];
    const a = chapterize(commits);
    const b = chapterize([...commits].reverse());
    assert.deepEqual(a, b);
  });
});

describe('buildTitle', () => {
  test('single commit uses subject', () => {
    const c = makeCommit({ message: 'feat(parser): handle unicode' });
    assert.equal(buildTitle('Parser', 'feat', [c]), 'Handle unicode');
  });

  test('multi-commit uses topic + type', () => {
    const commits = [
      makeCommit({ message: 'feat(auth): a' }),
      makeCommit({ message: 'fix(auth): b', committerDate: new Date(BASE + 1) }),
    ];
    assert.equal(buildTitle('Auth', 'feat', commits), 'Auth Features');
  });
});

// ---- narrate ---------------------------------------------------------------

describe('narrate', () => {
  test('mentions commits, files and net effect', () => {
    const c1 = makeCommit({ message: 'feat(auth): login flow', files: [file('src/auth/login.ts', 80, 4)] });
    const c2 = makeCommit({ message: 'fix(auth): empty token', files: [file('src/auth/token.ts', 12, 9)], committerDate: new Date(BASE + 3_600_000) });
    const [ch] = chapterize([c1, c2]);
    const text = narrate(ch!, [c1, c2], { repositoryName: 'sandbox' });
    assert.match(text, /2 commits on sandbox/);
    assert.match(text, /login flow/);
    assert.match(text, /auth/);
    assert.match(text, /92 lines added/);
    assert.match(text, /13 removed/);
  });

  test('empty commits → empty narration', () => {
    assert.equal(narrate({ ...emptyChapter() }, []), '');
  });
});

function emptyChapter() {
  return {
    order: 0,
    title: '',
    description: '',
    startSha: '',
    endSha: '',
    commitShas: [],
    commitCount: 0,
    stats: { additions: 0, deletions: 0, filesTouched: 0, authors: [], startedAt: '', endedAt: '' },
  };
}
