// One-off repair: finalize the phantom-RUNNING job and verify chapter linking.
import { PrismaClient } from '../src/generated/prisma/index.js';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public' });
const prisma = new PrismaClient({ adapter });

const jobId = 'cmxb2cm9m00033outk4kppn72';

// 1. Repair the finalize clobber: the pipeline wrote COMPLETED, then a stale
//    progress(100) fire-and-forget write reverted the status to RUNNING.
const job = await prisma.indexingJob.findUnique({ where: { id: jobId } });
if (job && job.status === 'RUNNING' && job.progress === 100) {
  await prisma.indexingJob.update({
    where: { id: jobId },
    data: { status: 'COMPLETED', completedAt: new Date(), checkpoint: 0, error: null },
  });
  console.log('repaired phantom-RUNNING job -> COMPLETED');
} else {
  console.log('job state:', job?.status, job?.progress, '- no repair needed');
}

// 2. Verify every commit's chapterId references a real ChangeChapter id
//    (the old code wrote git shas into the FK column).
const repoId = 'cmxasii2d0007ncut0jz7yclb';
const [total, linked, orphans] = await Promise.all([
  prisma.commit.count({ where: { repositoryId: repoId } }),
  prisma.commit.count({ where: { repositoryId: repoId, chapterId: { not: null } } }),
  prisma.commit.count({
    where: { repositoryId: repoId, chapterId: { not: null }, chapter: { is: null } },
  }),
]);
console.log(JSON.stringify({ total, linked, orphanedChapterLinks: orphans }));

const sample = await prisma.commit.findFirst({
  where: { repositoryId: repoId, chapterId: { not: null } },
  select: { sha: true, chapterId: true, chapter: { select: { id: true, title: true } } },
});
console.log('sample link:', JSON.stringify(sample));

await prisma.$disconnect();
