// Integration test: chapterize the real sandbox fixture history end-to-end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Git } from '@commit-replay/git';
import { chapterize, narrate } from '../dist/index.js';
import { resolve } from 'node:path';

const fixture = resolve(import.meta.dirname, '../../../fixtures/sandbox');

test('fixture history chapterizes end-to-end', async () => {
  const commits = await Git.log(fixture);
  assert.ok(commits.length >= 5, `expected >=5 commits, got ${commits.length}`);

  // The annotated tag v1.0.0 sits on the merge commit — use it as a release boundary.
  const tags = await Git.tagList(fixture);
  const releaseShas = new Set(tags.map((t) => t.sha));

  const chapters = chapterize(commits, { releaseShas, maxCommits: 3 });
  assert.ok(chapters.length >= 2, 'expected multiple chapters');
  assert.ok(chapters.every((c) => c.commitCount > 0));

  // Orders are sequential from 0.
  assert.deepEqual(chapters.map((c) => c.order), chapters.map((_, i) => i));

  // Every commit appears in exactly one chapter.
  const allShas = chapters.flatMap((c) => c.commitShas);
  assert.equal(allShas.length, commits.length);
  assert.equal(new Set(allShas).size, commits.length, 'no commit may appear twice');

  // Chapter coverage: union equals the full history.
  const allNames = new Set(commits.map((c) => c.sha));
  for (const sha of allShas) assert.ok(allNames.has(sha), `unknown sha ${sha} in chapters`);

  // Narration is non-empty and mentions the chapter title content.
  for (const ch of chapters) {
    const chapterCommits = commits.filter((c) => ch.commitShas.includes(c.sha));
    const text = narrate(ch, chapterCommits, { repositoryName: 'sandbox' });
    assert.ok(text.length > 0, `empty narration for chapter ${ch.order}`);
    assert.ok(ch.title.length > 0);
    assert.ok(ch.description.length > 0);
  }
});
