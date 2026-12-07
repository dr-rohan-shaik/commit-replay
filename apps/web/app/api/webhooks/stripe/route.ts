// POST /api/webhooks/stripe — handles Stripe events (checkout.session.completed, customer.subscription.updated, etc.)
// Verifies webhook signature using Stripe's constructEvent.

import { NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { Plan, SubscriptionStatus } from '@commit-replay/database';
import Stripe from 'stripe';

export const dynamic = 'force-dynamic';

const stripeSecret = process.env.STRIPE_SECRET_KEY;
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

const stripe = stripeSecret ? new Stripe(stripeSecret) : null;

function mapPriceIdToPlan(priceId: string): Plan {
  if (priceId === process.env.STRIPE_PRICE_MAX) return Plan.MAX;
  if (priceId === process.env.STRIPE_PRICE_PRO) return Plan.PRO;
  return Plan.PRO; // default fallback
}

function mapMetadataPlan(plan: string | undefined): Plan {
  if (plan === Plan.MAX) return Plan.MAX;
  if (plan === Plan.PRO) return Plan.PRO;
  return Plan.PRO;
}

export async function POST(request: Request) {
  const payload = await request.text();
  const signature = request.headers.get('stripe-signature');

  if (!stripe || !webhookSecret) {
    console.warn('[stripe webhook] STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET not configured; skipping signature verification');
    // Dev fallback: parse without verification
    let event: Stripe.Event;
    try {
      event = JSON.parse(payload) as Stripe.Event;
    } catch {
      return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
    }
    return handleEvent(event);
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(payload, signature!, webhookSecret);
  } catch (err) {
    console.error('[stripe webhook] Signature verification failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Webhook signature verification failed' }, { status: 400 });
  }

  return handleEvent(event);
}

async function handleEvent(event: Stripe.Event): Promise<NextResponse> {
  const session = event.data?.object as Stripe.Checkout.Session | Stripe.Subscription;

  switch (event.type) {
    case 'checkout.session.completed': {
      const checkoutSession = session as Stripe.Checkout.Session;
      const userId = checkoutSession.metadata?.userId;
      const stripeSubscriptionId = checkoutSession.subscription as string;

      if (userId && stripeSubscriptionId) {
        const plan = mapMetadataPlan(checkoutSession.metadata?.plan);
        await prisma.subscription.upsert({
          where: { stripeSubscriptionId },
          create: {
            userId,
            stripeSubscriptionId,
            plan,
            status: SubscriptionStatus.ACTIVE,
            currentPeriodStart: new Date(),
            currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          },
          update: {
            status: SubscriptionStatus.ACTIVE,
            plan,
          },
        });

        await prisma.user.update({
          where: { id: userId },
          data: { stripeCustomerId: checkoutSession.customer as string },
        });
      }
      break;
    }

    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const subscription = session as Stripe.Subscription;
      const stripeSubscriptionId = subscription.id;
      const status = subscription.status === 'active' ? SubscriptionStatus.ACTIVE :
                     subscription.status === 'canceled' ? SubscriptionStatus.CANCELLED :
                     SubscriptionStatus.PAST_DUE;

      // Determine plan from the first subscription item's price
      const item = subscription.items?.data?.[0];
      const priceId = item?.price?.id;
      const plan = priceId ? mapPriceIdToPlan(priceId) : undefined;

      // Newer Stripe API versions put period dates on subscription items.
      await prisma.subscription.update({
        where: { stripeSubscriptionId },
        data: {
          status,
          currentPeriodStart: item?.current_period_start ? new Date(item.current_period_start * 1000) : new Date(),
          currentPeriodEnd: item?.current_period_end ? new Date(item.current_period_end * 1000) : new Date(),
          ...(plan ? { plan } : {}),
        },
      });
      break;
    }
  }

  return NextResponse.json({ received: true });
}
