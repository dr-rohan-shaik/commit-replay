// Dedupe ChangedFile rows on (commitId, path), keeping the lowest id.
import { PrismaClient } from '../src/generated/prisma/index.js';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public' });
const prisma = new PrismaClient({ adapter });

const dupes = await prisma.$queryRawUnsafe(`
  SELECT "commitId", "path", COUNT(*)::int AS n
  FROM "ChangedFile"
  GROUP BY "commitId", "path"
  HAVING COUNT(*) > 1
  LIMIT 5
`);
console.log('duplicate (commitId, path) groups (sample):', JSON.stringify(dupes));

const total = await prisma.$queryRawUnsafe(`
  SELECT COALESCE(SUM(n - 1), 0)::int AS extra FROM (
    SELECT COUNT(*) AS n FROM "ChangedFile" GROUP BY "commitId", "path" HAVING COUNT(*) > 1
  ) t
`);
console.log('extra duplicate rows to delete:', JSON.stringify(total));

const n = Number(total[0]?.extra ?? 0);
if (n > 0) {
  const del = await prisma.$executeRawUnsafe(`
    DELETE FROM "ChangedFile" cf
    USING (
      SELECT MIN(id) AS keep, "commitId", "path"
      FROM "ChangedFile"
      GROUP BY "commitId", "path"
      HAVING COUNT(*) > 1
    ) d
    WHERE cf."commitId" = d."commitId" AND cf."path" = d."path" AND cf.id <> d.keep
  `);
  console.log('deleted:', del);
} else {
  console.log('no duplicates — safe to add unique constraint');
}

await prisma.$disconnect();
