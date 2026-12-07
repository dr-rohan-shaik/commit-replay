// Billing and Plan management for Commit Replay.
// Single source of truth for plan limits, feature entitlements, and usage quotas.

import { prisma } from '@commit-replay/database';
import { Plan, SubscriptionStatus, UsageType } from '@commit-replay/database';

export interface PlanLimits {
  maxRepos: number;
  privateRepos: boolean;
  aiNarration: boolean;
  aiQuotaDaily: number;      // AI analyses per day (0 = disabled)
  priorityQueue: boolean;
  exportEnabled: boolean;
  apiAccess: boolean;
  shareLinks: boolean;
  teamMembers: number;       // 0 = individual only
}

export const PLAN_PRICES_USD: Record<Plan, number> = {
  [Plan.FREE]: 0,
  [Plan.PRO]: 12,
  [Plan.MAX]: 29,
};

export const PLAN_CONFIGS: Record<Plan, PlanLimits> = {
  [Plan.FREE]: {
    maxRepos: 3,
    privateRepos: false,
    aiNarration: false,
    aiQuotaDaily: 0,
    priorityQueue: false,
    exportEnabled: false,
    apiAccess: false,
    shareLinks: false,
    teamMembers: 0,
  },
  [Plan.PRO]: {
    maxRepos: 25,
    privateRepos: true,
    aiNarration: true,
    aiQuotaDaily: 500,
    priorityQueue: false,
    exportEnabled: true,
    apiAccess: true,
    shareLinks: true,
    teamMembers: 0,
  },
  [Plan.MAX]: {
    maxRepos: 200,
    privateRepos: true,
    aiNarration: true,
    aiQuotaDaily: 5000,
    priorityQueue: true,
    exportEnabled: true,
    apiAccess: true,
    shareLinks: true,
    teamMembers: 10,
  },
};

/** Get the current active plan for a user. Defaults to FREE if no subscription exists. */
export async function getUserPlan(userId: string): Promise<Plan> {
  const subscription = await prisma.subscription.findFirst({
    where: {
      userId,
      status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIAL] },
    },
    orderBy: { createdAt: 'desc' },
    select: { plan: true },
  });
  return subscription?.plan ?? Plan.FREE;
}

/** Get the plan limits for a user. */
export async function getUserPlanLimits(userId: string): Promise<PlanLimits> {
  const plan = await getUserPlan(userId);
  return PLAN_CONFIGS[plan];
}

/** Centralized feature entitlement check. */
export async function checkFeatureAccess(
  userId: string,
  feature: keyof PlanLimits
): Promise<boolean> {
  const limits = await getUserPlanLimits(userId);
  const value = limits[feature];
  return typeof value === 'boolean' ? value : value > 0;
}

/** Check if user can index another repository. */
export async function checkRepositoryLimit(userId: string): Promise<{ allowed: boolean; current: number; limit: number }> {
  const limits = await getUserPlanLimits(userId);
  const count = await prisma.repository.count({
    where: {
      indexingJobs: {
        some: { userId }
      }
    }
  });
  return { allowed: count < limits.maxRepos, current: count, limit: limits.maxRepos };
}

/** Check if user has AI quota remaining for today. */
export async function checkAIQuota(userId: string): Promise<{ allowed: boolean; used: number; limit: number }> {
  const limits = await getUserPlanLimits(userId);
  if (!limits.aiNarration || limits.aiQuotaDaily === 0) {
    return { allowed: false, used: 0, limit: 0 };
  }
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const used = await prisma.usageRecord.aggregate({
    where: {
      userId,
      type: UsageType.AI_TOKENS_USED,
      createdAt: { gte: startOfDay },
    },
    _sum: { quantity: true },
  });
  const usedCount = used._sum.quantity ?? 0;
  return { allowed: usedCount < limits.aiQuotaDaily, used: usedCount, limit: limits.aiQuotaDaily };
}

/** Record usage for a specific action. */
export async function recordUsage(
  userId: string,
  type: UsageType,
  quantity: number = 1,
  organizationId?: string
): Promise<void> {
  await prisma.usageRecord.create({
    data: { userId, type, quantity, organizationId },
  });
}

/** Get usage summary for the current billing period. */
export async function getUsageSummary(userId: string, organizationId?: string): Promise<Record<UsageType, number>> {
  const where = organizationId
    ? { userId, organizationId }
    : { userId, organizationId: null };
  
  const records = await prisma.usageRecord.groupBy({
    by: ['type'],
    where,
    _sum: { quantity: true },
  });
  
  const summary: Partial<Record<UsageType, number>> = {};
  for (const r of records) {
    summary[r.type] = r._sum.quantity ?? 0;
  }
  return summary as Record<UsageType, number>;
}

/** @deprecated Use checkRepositoryLimit instead. Kept for backward compatibility. */
export async function canIndexMoreRepos(userId: string): Promise<boolean> {
  const { allowed } = await checkRepositoryLimit(userId);
  return allowed;
}
