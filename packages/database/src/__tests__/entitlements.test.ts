import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../index.js';

describe('Subscription and entitlement tests', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('should have SubscriptionStatus enum in the database schema', async () => {
    const subscriptions = await prisma.subscription.findMany({
      select: { status: true },
      distinct: ['status'],
    });
    // Currently only ACTIVE subscriptions exist
    expect(subscriptions.length).toBeGreaterThan(0);
    expect(subscriptions[0]?.status).toBe('ACTIVE');
  });

  it('should have AI Consent model with consent field', async () => {
    const consents = await prisma.aIConsent.findMany({ take: 2 });
    for (const consent of consents) {
      expect(consent).toHaveProperty('consent');
      expect(typeof consent.consent).toBe('boolean');
    }
  });

  it('should verify user exists with subscription', async () => {
    const user = await prisma.user.findFirst({
      where: { subscriptions: { some: { status: 'ACTIVE' } } },
      select: { 
        id: true, 
        email: true,
        subscriptions: { 
          where: { status: 'ACTIVE' },
          select: { plan: true, status: true }
        }
      },
    });
    expect(user).toBeDefined();
    expect(user!.subscriptions.length).toBeGreaterThan(0);
  });

  it('should verify repository has indexing job', async () => {
    const repo = await prisma.repository.findFirst({
      where: { indexingJobs: { some: {} } },
      select: { 
        id: true, 
        name: true,
        indexingJobs: { take: 1, select: { status: true } }
      },
    });
    expect(repo).toBeDefined();
    expect(repo!.indexingJobs[0]?.status).toBeDefined();
  });
});