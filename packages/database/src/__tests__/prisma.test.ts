import { describe, it, expect, afterAll } from 'vitest';
import { prisma } from '../index.js';

describe('Database constraints', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('should have composite unique constraint on Commit(repositoryId, sha)', async () => {
    const constraints = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'Commit' AND indexdef LIKE '%UNIQUE%' AND indexdef LIKE '%repositoryId%' AND indexdef LIKE '%sha%'
    `;
    expect(constraints.length).toBeGreaterThan(0);
    expect(constraints[0]?.indexname).toBe('Commit_repositoryId_sha_key');
  });

  it('should enforce unique repositoryId_sha combinations', async () => {
    const repo = await prisma.repository.findFirst();
    expect(repo).toBeDefined();

    const sha1 = 'test-unique-sha-constraint-1';
    const now = new Date();
    
    await prisma.commit.create({
      data: { 
        sha: sha1, 
        repositoryId: repo!.id, 
        authorName: 'Test', 
        authorEmail: 'test@test.com', 
        message: 'Test',
        authorDate: now,
        committerName: 'Test',
        committerEmail: 'test@test.com',
        committerDate: now,
      },
    });

    await expect(
      prisma.commit.create({
        data: { 
          sha: sha1, 
          repositoryId: repo!.id, 
          authorName: 'Test2', 
          authorEmail: 'test2@test.com', 
          message: 'Test2',
          authorDate: now,
          committerName: 'Test2',
          committerEmail: 'test2@test.com',
          committerDate: now,
        },
      })
    ).rejects.toThrow();

    await prisma.commit.deleteMany({ where: { sha: sha1 } });
  });
});