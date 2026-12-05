import Link from 'next/link';
import { headers } from 'next/headers';
import { getCurrentUser, getGithubConfig } from '@/lib/auth';
import { getUserPlan } from '@/lib/billing';
import { UserNav } from '../user-nav';
import { PricingPage } from '../billing';
import { Plan } from '@commit-replay/database';

export const dynamic = 'force-dynamic';

export default async function BillingRoute(props: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  const { checkout } = await props.searchParams;
  const reqHeaders = await headers();
  const sessionId = reqHeaders.get('cookie')?.match(/cr_session=([^;]+)/)?.[1];
  const user = await getCurrentUser(sessionId);
  const githubConfig = getGithubConfig();

  const currentPlan = user ? await getUserPlan(user.id) : Plan.FREE;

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

        <div className="flex justify-center">
          <PricingPage currentPlan={currentPlan} />
        </div>
      </div>
    </main>
  );
}
