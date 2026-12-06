/** Smoke test: resolve key → gateway round-trip → feature + cache, against the real DB and gateway. */
process.env.DATABASE_URL ??= 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public';

import { resolveGatewayKey, complete, isGatewayConfigured } from '../src/engine.js';
import { generateCommitSummary } from '../src/features.js';

console.log('gateway configured:', isGatewayConfigured());
console.log('key resolved:', resolveGatewayKey()?.slice(0, 10) + '...');

const t0 = Date.now();
const direct = await complete('Reply with exactly: GATEWAY-OK', { maxTokens: 20, temperature: 0 });
console.log(`direct call (${Date.now() - t0}ms):`, direct?.text, '| model:', direct?.model);

// Real end-to-end: pick a commit from the DB and generate + cache a summary.
const { prisma } = await import('@commit-replay/database');
const repo = await prisma.repository.findFirst({ select: { id: true, owner: true, name: true } });
if (!repo) {
  console.log('no repositories in DB — skipping feature test');
  process.exit(0);
}
const commit = await prisma.commit.findFirst({
  where: { repositoryId: repo.id },
  include: { changedFiles: { take: 5, select: { path: true } } },
});
if (!commit) {
  console.log('no commits for repo — skipping feature test');
  process.exit(0);
}

console.log(`\nfeature test: ${repo.owner}/${repo.name} @ ${commit.sha.slice(0, 7)}`);
const r1 = await generateCommitSummary(repo.id, `${repo.owner}/${repo.name}`, {
  sha: commit.sha,
  message: commit.message,
  authorName: commit.authorName,
  insertions: commit.insertions,
  deletions: commit.deletions,
  files: commit.changedFiles,
});
console.log('generatedBy:', r1.generatedBy);
console.log('summary:', r1.text);

// Second call must hit the cache (much faster, same content).
const t1 = Date.now();
const r2 = await generateCommitSummary(repo.id, `${repo.owner}/${repo.name}`, {
  sha: commit.sha,
  message: commit.message,
  authorName: commit.authorName,
  insertions: commit.insertions,
  deletions: commit.deletions,
  files: commit.changedFiles,
});
console.log(`\nsecond call (${Date.now() - t1}ms): generatedBy=${r2.generatedBy}, cacheHit=${r1.text === r2.text}`);

const cached = await prisma.aIAnalysis.findMany({
  where: { repositoryId: repo.id, analysisType: 'COMMIT_SUMMARY' },
  select: { model: true, promptHash: true, tokenUsage: true },
});
console.log('cached rows:', JSON.stringify(cached, null, 2));
await prisma.$disconnect();
