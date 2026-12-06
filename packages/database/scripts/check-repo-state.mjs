// Check job + repo state for a repository id passed as argv[2].
import { PrismaClient } from '../src/generated/prisma/index.js';
import { PrismaPg } from '@prisma/adapter-pg';

const repoId = process.argv[2] ?? 'cmxasii2d0007ncut0jz7yclb';
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public' });
const prisma = new PrismaClient({ adapter });

const jobs = await prisma.indexingJob.findMany({
  where: { repositoryId: repoId },
  orderBy: { createdAt: 'desc' },
  take: 3,
  select: { id: true, status: true, progress: true, totalCommits: true, error: true, createdAt: true },
});
console.log('JOBS:', JSON.stringify(jobs, null, 1));

const repo = await prisma.repository.findUnique({ where: { id: repoId }, select: { indexedAt: true, headSha: true } });
console.log('REPO:', JSON.stringify(repo));

const [commits, chapters, files] = await Promise.all([
  prisma.commit.count({ where: { repositoryId: repoId } }),
  prisma.changeChapter.count({ where: { repositoryId: repoId } }),
  prisma.changedFile.count({ where: { repositoryId: repoId } }),
]);
console.log('COUNTS:', JSON.stringify({ commits, chapters, files }));

await prisma.$disconnect();
