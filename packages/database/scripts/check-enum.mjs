process.env.DATABASE_URL ??= 'postgresql://postgres:commitreplay@127.0.0.1:5433/commit_replay?schema=public';
const { prisma } = await import('../src/index.js');

const rows = await prisma.$queryRawUnsafe('SELECT enum_range(NULL::"AnalysisType") AS vals');
console.log('AnalysisType enum values:', JSON.stringify(rows[0].vals));
await prisma.$disconnect();
