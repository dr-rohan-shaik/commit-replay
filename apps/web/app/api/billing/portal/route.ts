// POST /api/billing/portal — creates a Stripe Billing Portal session for subscription management.
// Allows users to upgrade/downgrade/cancel subscriptions, update payment methods, view invoices.

import { NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import Stripe from 'stripe';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    return NextResponse.json(
      { error: 'Billing is not configured in this environment (STRIPE_SECRET_KEY missing).' },
      { status: 503 },
    );
  }

  const sessionId = request.headers.get('cookie')?.match(/cr_session=([^;]+)/)?.[1];
  if (!sessionId) {
    return NextResponse.json({ error: 'not authenticated' }, { status: 401 });
  }
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: { user: true },
  });
  if (!session || session.expires < new Date()) {
    return NextResponse.json({ error: 'not authenticated' }, { status: 401 });
  }

  const user = session.user;
  if (!user.stripeCustomerId) {
    return NextResponse.json({ error: 'No Stripe customer found. Subscribe first.' }, { status: 400 });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;

  const stripe = new Stripe(secretKey);

  try {
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      return_url: `${appUrl}/billing`,
    });

    return NextResponse.json({ url: portalSession.url });
  } catch (err) {
    console.error('[billing/portal] Error creating portal session:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create portal session' },
      { status: 502 },
    );
  }
}