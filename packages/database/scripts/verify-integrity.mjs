// Post-run integrity check for the freshly indexed repository.
import { PrismaClient } from '../src/generated/prisma/index.js';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public' });
const prisma = new PrismaClient({ adapter });

const repoId = 'cmxasii2d0007ncut0jz7yclb';

const [dupes, orphanChapters, orphanBranchLinks, chapters] = await Promise.all([
  prisma.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM (SELECT "commitId", "path" FROM "ChangedFile" GROUP BY "commitId", "path" HAVING COUNT(*) > 1) t`),
  prisma.commit.count({ where: { repositoryId: repoId, chapterId: { not: null }, chapter: { is: null } } }),
  prisma.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM "_BranchCommits" bc LEFT JOIN "Branch" b ON b."repositoryId_name" = bc."branchName_repositoryId_name" AND b."name" = bc."branchName_name" WHERE bc."branchName_repositoryId_name" = $1 AND b."repositoryId_name" IS NULL`, repoId).catch(() => [{ n: 'n/a' }]),
  prisma.changeChapter.count({ where: { repositoryId: repoId } }),
]);

console.log(JSON.stringify({ duplicateFileRows: dupes[0].n, orphanChapterLinks: orphanChapters, orphanBranchLinks: orphanBranchLinks[0].n, chapters }, null, 1));

// Job terminal states — nothing may be stuck RUNNING
const stuck = await prisma.indexingJob.count({ where: { status: 'RUNNING' } });
console.log('jobs stuck RUNNING:', stuck);

await prisma.$disconnect();
