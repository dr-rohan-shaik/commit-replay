// One-time backfill: ensure the demo user holds a membership in the demo org.
// getDemoWorkspace() now creates this on org creation, but orgs created before
// that fix lack it. Idempotent.
import { PrismaClient } from '../src/generated/prisma/index.js';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public' });
const prisma = new PrismaClient({ adapter });

const demo = await prisma.user.findUnique({ where: { email: 'demo@commitreplay.local' }, select: { id: true } });
const org = await prisma.organization.findUnique({ where: { slug: 'demo' }, select: { id: true } });
if (!demo || !org) {
  console.log('demo user/org missing — nothing to backfill');
} else {
  await prisma.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: org.id, userId: demo.id } },
    create: { userId: demo.id, organizationId: org.id, role: 'OWNER' },
    update: {},
    select: { id: true },
  });
  console.log('demo membership ensured:', { userId: demo.id, organizationId: org.id });
}

await prisma.$disconnect();
