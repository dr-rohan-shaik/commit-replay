// Show repository source identity for re-indexing.
import { PrismaClient } from '../src/generated/prisma/index.js';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public' });
const prisma = new PrismaClient({ adapter });

const repos = await prisma.repository.findMany({
  select: { id: true, name: true, owner: true, defaultBranch: true, organizationId: true },
});
console.log(JSON.stringify(repos, null, 1));

await prisma.$disconnect();
