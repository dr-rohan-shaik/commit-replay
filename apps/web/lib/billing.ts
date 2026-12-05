// Billing and Plan management for Commit Replay.

import { prisma } from '@commit-replay/database';
import { Plan, SubscriptionStatus, UsageType } from '@commit-replay/database';

export interface PlanLimits {
  maxRepos: number;
  aiNarration: boolean;
  privateRepos: boolean;
}

export const PLAN_CONFIGS: Record<Plan, PlanLimits> = {
  [Plan.FREE]: {
    maxRepos: 3,
    aiNarration: false,
    privateRepos: false,
  },
  [Plan.PRO]: {
    maxRepos: 25,
    aiNarration: true,
    privateRepos: true,
  },
  [Plan.TEAM]: {
    maxRepos: 100,
    aiNarration: true,
    privateRepos: true,
  },
  [Plan.ENTERPRISE]: {
    maxRepos: 1000,
    aiNarration: true,
    privateRepos: true,
  },
};

/** Get the current active plan for a user. Defaults to FREE if no subscription exists. */
export async function getUserPlan(userId: string): Promise<Plan> {
  const subscription = await prisma.subscription.findFirst({
    where: { userId, status: SubscriptionStatus.ACTIVE },
    select: { plan: true },
  });
  return subscription?.plan ?? Plan.FREE;
}

/** Check if a user can index more repositories based on their current plan. */
export async function canIndexMoreRepos(userId: string): Promise<boolean> {
  const plan = await getUserPlan(userId);
  const config = PLAN_CONFIGS[plan];
  
  if (plan === Plan.ENTERPRISE) return true;

  const count = await prisma.repository.count({
    where: {
      indexingJobs: {
        some: { userId }
      }
    }
  });

  return count < config.maxRepos;
}

/** Record usage for a specific action. */
export async function recordUsage(userId: string, type: UsageType, quantity: number = 1): Promise<void> {
  await prisma.usageRecord.create({
    data: {
      userId,
      type,
      quantity,
    },
  });
}
