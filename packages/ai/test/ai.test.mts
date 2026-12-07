import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowRateLimitedCall,
  complete,
  generateCommitSummary,
  explainFileChange,
  generatePRSummary,
  generateReleaseStory,
  generateChapterNarration,
  answerRepositoryQuestion,
} from '../dist/index.js';

describe('@commit-replay/ai fallback & rate limit', () => {
  test('allowRateLimitedCall enforces per-key budget', () => {
    const key = `test-bucket-${Date.now()}`;
    for (let i = 0; i < 30; i++) {
      assert.equal(allowRateLimitedCall(key), true);
    }
    assert.equal(allowRateLimitedCall(key), false);
  });

  test('complete returns null when gateway is unreachable', async () => {
    const prevUrl = process.env.FREELLMAPI_URL;
    const prevKey = process.env.FREELLMAPI_API_KEY;
    const prevTimeout = process.env.AI_TIMEOUT_MS;
    process.env.FREELLMAPI_URL = 'http://127.0.0.1:1/v1/chat/completions';
    process.env.FREELLMAPI_API_KEY = 'test-key';
    process.env.AI_TIMEOUT_MS = '200';
    try {
      const result = await complete('Hello');
      assert.equal(result, null);
    } finally {
      if (prevUrl === undefined) delete process.env.FREELLMAPI_URL;
      else process.env.FREELLMAPI_URL = prevUrl;
      if (prevKey === undefined) delete process.env.FREELLMAPI_API_KEY;
      else process.env.FREELLMAPI_API_KEY = prevKey;
      if (prevTimeout === undefined) delete process.env.AI_TIMEOUT_MS;
      else process.env.AI_TIMEOUT_MS = prevTimeout;
    }
  });

  test('all AI features fall back deterministically when gateway is unreachable', async () => {
    const prevUrl = process.env.FREELLMAPI_URL;
    const prevKey = process.env.FREELLMAPI_API_KEY;
    const prevTimeout = process.env.AI_TIMEOUT_MS;
    process.env.FREELLMAPI_URL = 'http://127.0.0.1:1/v1/chat/completions';
    process.env.FREELLMAPI_API_KEY = 'test-key';
    process.env.AI_TIMEOUT_MS = '150';

    const repoId = `nonexistent-repo-${Date.now()}`;
    const repoName = 'acme/demo';

    try {
      const commitSummary = await generateCommitSummary(repoId, repoName, {
        sha: '1234567890abcdef1234567890abcdef12345678',
        message: 'feat(auth): add login',
        authorName: 'Alice',
        insertions: 12,
        deletions: 3,
      });
      assert.equal(commitSummary.generatedBy, 'DETERMINISTIC');
      assert.match(commitSummary.text, /Alice/);

      const fileExplanation = await explainFileChange(repoId, repoName, {
        path: 'src/auth.ts',
        status: 'ADDED',
        additions: 20,
        deletions: 0,
        commit: {
          sha: '1234567890abcdef1234567890abcdef12345678',
          message: 'feat(auth): add login',
          authorName: 'Alice',
        },
      });
      assert.equal(fileExplanation.generatedBy, 'DETERMINISTIC');
      assert.match(fileExplanation.text, /src\/auth\.ts/);

      const prSummary = await generatePRSummary(repoId, repoName, {
        number: 42,
        title: 'Add OAuth login',
        state: 'MERGED',
        authorName: 'Alice',
        commits: [{ sha: '1234567', message: 'feat: oauth', authorName: 'Alice' }],
      });
      assert.equal(prSummary.generatedBy, 'DETERMINISTIC');
      assert.match(prSummary.text, /PR #42/);

      const releaseStory = await generateReleaseStory(repoId, repoName, {
        name: 'v1.0.0',
        tagName: 'v1.0.0',
        commits: [{ sha: '1234567', message: 'feat: launch', authorName: 'Alice' }],
      });
      assert.equal(releaseStory.generatedBy, 'DETERMINISTIC');
      assert.match(releaseStory.text, /v1\.0\.0/);

      const now = new Date('2025-01-01T00:00:00Z');
      const chapterNarration = await generateChapterNarration(
        repoId,
        repoName,
        {
          order: 0,
          title: 'Auth Features',
          description: '1 commit',
          startSha: '1234567890abcdef1234567890abcdef12345678',
          endSha: '1234567890abcdef1234567890abcdef12345678',
          commitShas: ['1234567890abcdef1234567890abcdef12345678'],
          commitCount: 1,
          stats: {
            additions: 10,
            deletions: 0,
            filesTouched: 1,
            authors: ['Alice'],
            startedAt: now.toISOString(),
            endedAt: now.toISOString(),
          },
        },
        [
          {
            sha: '1234567890abcdef1234567890abcdef12345678',
            shortSha: '1234567',
            message: 'feat(auth): add login',
            authorName: 'Alice',
            authorEmail: 'alice@example.com',
            authorDate: now,
            committerName: 'Alice',
            committerEmail: 'alice@example.com',
            committerDate: now,
            parentIds: [],
            files: [
              {
                path: 'src/auth.ts',
                status: 'A',
                additions: 10,
                deletions: 0,
                changes: 10,
                type: 'CODE',
              },
            ],
          },
        ],
      );
      assert.equal(chapterNarration.generatedBy, 'DETERMINISTIC');
      assert.ok(chapterNarration.text.length > 0);

      const qa = await answerRepositoryQuestion(repoId, repoName, 'how does auth work');
      assert.equal(qa.generatedBy, 'DETERMINISTIC');
      assert.ok(qa.text.length > 0);
    } finally {
      if (prevUrl === undefined) delete process.env.FREELLMAPI_URL;
      else process.env.FREELLMAPI_URL = prevUrl;
      if (prevKey === undefined) delete process.env.FREELLMAPI_API_KEY;
      else process.env.FREELLMAPI_API_KEY = prevKey;
      if (prevTimeout === undefined) delete process.env.AI_TIMEOUT_MS;
      else process.env.AI_TIMEOUT_MS = prevTimeout;
    }
  });
});
