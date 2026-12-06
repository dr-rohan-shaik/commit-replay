// One-off DB inspection: orgs, memberships, repo ownership.
import { PrismaClient } from '.././src/generated/prisma/index.js';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public' });
const prisma = new PrismaClient({ adapter });

const orgs = await prisma.organization.findMany({ select: { id: true, slug: true, name: true, ownerId: true } });
console.log('ORGANIZATIONS:', JSON.stringify(orgs, null, 1));

const users = await prisma.user.findMany({
  select: { id: true, email: true, memberships: { select: { organizationId: true, role: true } } },
});
console.log('USERS:', JSON.stringify(users, null, 1));

const repos = await prisma.repository.findMany({
  select: { id: true, owner: true, name: true, organizationId: true, indexedAt: true, createdAt: true },
  orderBy: { createdAt: 'desc' },
  take: 10,
});
console.log('REPOS:', JSON.stringify(repos, null, 1));

await prisma.$disconnect();
