'use client';

import { useState } from 'react';

const PLANS = [
  {
    id: 'FREE',
    name: 'Free',
    price: '$0',
    priceDesc: '/mo',
    featured: false,
    limits: { maxRepos: 3, aiNarration: false, privateRepos: false },
    features: [
      '3 public repositories',
      'Deterministic chapterization',
      'Commit replay viewer',
      'Community support',
    ],
  },
  {
    id: 'PRO',
    name: 'Pro',
    price: '$12',
    priceDesc: '/mo',
    featured: true,
    limits: { maxRepos: 25, aiNarration: true, privateRepos: true },
    features: [
      '25 repositories',
      'AI-powered chapter narration',
      'Private repositories',
      'Email support',
    ],
  },
  {
    id: 'TEAM',
    name: 'Team',
    price: '$40',
    priceDesc: '/mo',
    featured: false,
    limits: { maxRepos: 100, aiNarration: true, privateRepos: true },
    features: [
      '100 repositories',
      'AI-powered chapter narration',
      'Private repositories',
      'Priority support',
    ],
  },
] as const;

export function PricingPage({ currentPlan }: { currentPlan?: string }) {
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);

  async function handleUpgrade(plan: (typeof PLANS)[number]['id']) {
    if (loadingPlan === plan) return;
    setLoadingPlan(plan);
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plan }),
      });
      const data = await res.json();
      if (res.ok && data.url) {
        setCheckoutUrl(data.url);
      } else {
        alert(data.error ?? 'Failed to create checkout session');
      }
    } catch {
      alert('Failed to create checkout session');
    } finally {
      setLoadingPlan(null);
    }
  }

  return (
    <div className="w-full max-w-4xl">
      <header className="mb-12 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-zinc-100">Choose your plan</h1>
        <p className="mt-3 text-zinc-400">
          Start for free, upgrade anytime to unlock AI narration and more repositories.
        </p>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {PLANS.map((plan) => {
          const isSelected = plan.id === currentPlan;
          return (
            <div
              key={plan.id}
              className={`rounded-2xl border p-6 transition ${
                plan.featured
                  ? 'border-sky-500 bg-sky-500/10'
                  : 'border-zinc-800 bg-zinc-900/40'
              } ${isSelected ? 'ring-2 ring-sky-500' : ''}`}
            >
              <div className="flex items-center justify-between mb-4">
                <span className={`text-xs font-semibold uppercase tracking-wider ${
                  plan.featured ? 'text-sky-400' : 'text-zinc-500'
                }`}>
                  {plan.featured ? 'Most Popular' : ''}
                </span>
                {isSelected && (
                  <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] text-emerald-400">
                    Current Plan
                  </span>
                )}
              </div>
              <h2 className="text-xl font-bold text-zinc-100">{plan.name}</h2>
              <div className="mt-2 flex items-baseline gap-1">
                <span className="text-3xl font-bold text-zinc-100">{plan.price}</span>
                <span className="text-xs text-zinc-500">{plan.priceDesc}</span>
              </div>
              <ul className="mt-6 space-y-3">
                {plan.features.map((f, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-zinc-400">
                    <span className="flex h-3 w-3 items-center justify-center rounded-full border border-sky-500/30 bg-sky-500/10 text-[10px] text-sky-400">
                      ✓
                    </span>
                    {f}
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-6">
                <button
                  onClick={() => handleUpgrade(plan.id)}
                  disabled={loadingPlan === plan.id || isSelected}
                  className={`w-full rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
                    isSelected
                      ? 'bg-zinc-800 text-zinc-400 cursor-not-allowed'
                      : 'bg-sky-500 text-white hover:bg-sky-400 disabled:opacity-60'
                  }`}
                >
                  {isSelected ? 'Current Plan' : loadingPlan === plan.id ? 'Starting…' : `Get Started →`}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {checkoutUrl && (
        <div className="mt-8 rounded-lg border border-zinc-800 bg-zinc-900/40 p-6">
          <p className="text-sm text-zinc-300">
            Redirecting you to Stripe Checkout…
          </p>
          <button
            onClick={() => {
              window.location.href = checkoutUrl;
            }}
            className="mt-4 inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-zinc-700"
          >
            Open Checkout
          </button>
        </div>
      )}
    </div>
  );
}
