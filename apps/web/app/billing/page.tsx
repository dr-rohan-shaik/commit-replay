import Link from 'next/link';
import { headers } from 'next/headers';
import { getCurrentUser, getGithubConfig } from '@/lib/auth';
import { getUserPlan, getUserPlanLimits, PLAN_CONFIGS } from '@/lib/billing';
import { UserNav } from '../user-nav';
import { PricingPage } from '../billing';
import { Plan, SubscriptionStatus } from '@commit-replay/database';
import { prisma } from '@commit-replay/database';

export const dynamic = 'force-dynamic';

export default async function BillingRoute(props: {
  searchParams: Promise<{ checkout?: string; portal?: string }>;
}) {
  const { checkout, portal } = await props.searchParams;
  const reqHeaders = await headers();
  const sessionId = reqHeaders.get('cookie')?.match(/cr_session=([^;]+)/)?.[1];
  const user = await getCurrentUser(sessionId);
  const githubConfig = getGithubConfig();

  const currentPlan = user ? await getUserPlan(user.id) : Plan.FREE;
  const planLimits = user ? await getUserPlanLimits(user.id) : PLAN_CONFIGS[Plan.FREE];

  // Get subscription details if user has one
  let subscription = null;
  if (user) {
    subscription = await prisma.subscription.findFirst({
      where: { userId: user.id, status: SubscriptionStatus.ACTIVE },
      select: { stripeSubscriptionId: true, plan: true, currentPeriodEnd: true, status: true },
    });
  }

  return (
    <main className="flex min-h-screen flex-col items-center px-6 py-10">
      <div className="w-full max-w-4xl">
        <header className="mb-10 flex w-full items-center justify-between">
          <Link href="/" className="text-xl font-bold tracking-tight">
            Commit<span className="text-sky-400">Replay</span>
          </Link>
          <UserNav user={user} githubEnabled={githubConfig.enabled} />
        </header>

        {checkout === 'success' && (
          <div className="mb-8 rounded-lg border border-emerald-900/60 bg-emerald-950/40 px-4 py-3 text-sm text-emerald-300">
            Payment successful! Your plan will update shortly once Stripe confirms the subscription.
          </div>
        )}
        {checkout === 'cancelled' && (
          <div className="mb-8 rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 py-3 text-sm text-zinc-400">
            Checkout was cancelled. You can upgrade anytime.
          </div>
        )}
        {portal === 'success' && (
          <div className="mb-8 rounded-lg border border-emerald-900/60 bg-emerald-950/40 px-4 py-3 text-sm text-emerald-300">
            Subscription updated successfully!
          </div>
        )}

        {/* Current Subscription Status */}
        {user && subscription && (
          <div className="mb-8 rounded-lg border border-sky-500/30 bg-sky-500/10 p-6">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <p className="text-sm text-zinc-400">Current Subscription</p>
                <p className="text-xl font-bold text-zinc-100 capitalize">{subscription.plan.toLowerCase()} plan</p>
                <p className="text-sm text-zinc-500 mt-1">
                  Renews on {new Date(subscription.currentPeriodEnd).toLocaleDateString()}
                </p>
              </div>
              <button
                onClick={async () => {
                  const res = await fetch('/api/billing/portal', { method: 'POST' });
                  const data = await res.json();
                  if (res.ok && data.url) {
                    window.location.href = data.url;
                  } else {
                    alert(data.error ?? 'Failed to open billing portal');
                  }
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-sm font-medium text-sky-400 hover:bg-sky-500/20 transition"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                Manage Subscription
              </button>
            </div>
          </div>
        )}

        <div className="flex justify-center">
          <PricingPage currentPlan={currentPlan} />
        </div>

        {/* Usage Limits */}
        {user && (
          <div className="mt-12 rounded-lg border border-zinc-800 bg-zinc-900/40 p-6">
            <h2 className="text-lg font-semibold text-zinc-100 mb-4">Your Current Limits</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <p className="text-zinc-500">Repositories</p>
                <p className="text-xl font-bold text-zinc-100">{planLimits.maxRepos}</p>
              </div>
              <div>
                <p className="text-zinc-500">Private Repos</p>
                <p className="text-xl font-bold text-zinc-100">{planLimits.privateRepos ? 'Yes' : 'No'}</p>
              </div>
              <div>
                <p className="text-zinc-500">AI Daily Quota</p>
                <p className="text-xl font-bold text-zinc-100">{planLimits.aiQuotaDaily > 0 ? planLimits.aiQuotaDaily : 'N/A'}</p>
              </div>
              <div>
                <p className="text-zinc-500">API Access</p>
                <p className="text-xl font-bold text-zinc-100">{planLimits.apiAccess ? 'Yes' : 'No'}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
