import { describe, it, expect } from 'vitest';
import { Plan } from '@commit-replay/database';
import { PLAN_CONFIGS, PLAN_PRICES_USD } from '../lib/billing';

describe('Billing plans & limits', () => {
  it('defines FREE ($0), PRO ($12), and MAX ($29) pricing', () => {
    expect(PLAN_PRICES_USD[Plan.FREE]).toBe(0);
    expect(PLAN_PRICES_USD[Plan.PRO]).toBe(12);
    expect(PLAN_PRICES_USD[Plan.MAX]).toBe(29);
  });

  it('enforces FREE plan limits', () => {
    const free = PLAN_CONFIGS[Plan.FREE];
    expect(free.maxRepos).toBe(3);
    expect(free.privateRepos).toBe(false);
    expect(free.aiNarration).toBe(false);
    expect(free.aiQuotaDaily).toBe(0);
    expect(free.priorityQueue).toBe(false);
    expect(free.exportEnabled).toBe(false);
    expect(free.apiAccess).toBe(false);
    expect(free.shareLinks).toBe(false);
    expect(free.teamMembers).toBe(0);
  });

  it('enforces PRO ($12) plan limits', () => {
    const pro = PLAN_CONFIGS[Plan.PRO];
    expect(pro.maxRepos).toBe(25);
    expect(pro.privateRepos).toBe(true);
    expect(pro.aiNarration).toBe(true);
    expect(pro.aiQuotaDaily).toBe(500);
    expect(pro.priorityQueue).toBe(false);
    expect(pro.exportEnabled).toBe(true);
    expect(pro.apiAccess).toBe(true);
    expect(pro.shareLinks).toBe(true);
    expect(pro.teamMembers).toBe(0);
  });

  it('enforces MAX ($29) plan limits', () => {
    const max = PLAN_CONFIGS[Plan.MAX];
    expect(max.maxRepos).toBe(200);
    expect(max.privateRepos).toBe(true);
    expect(max.aiNarration).toBe(true);
    expect(max.aiQuotaDaily).toBe(5000);
    expect(max.priorityQueue).toBe(true);
    expect(max.exportEnabled).toBe(true);
    expect(max.apiAccess).toBe(true);
    expect(max.shareLinks).toBe(true);
    expect(max.teamMembers).toBe(10);
  });
});
