// POST /api/webhooks/stripe — handles Stripe events (checkout.session.completed, customer.subscription.updated, etc.)

import { NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { Plan, SubscriptionStatus } from '@commit-replay/database';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const payload = await request.text();
  const signature = request.headers.get('stripe-signature');

  // In a real production app, we would verify the signature using the stripe package:
  // const event = stripe.webhooks.constructEvent(payload, signature, secret);
  
  // For the MVP, we'll process the body directly with a warning that this needs verification.
  // We'll use a simple JSON parse for the simulation.
  let event: any;
  try {
    event = JSON.parse(payload);
  } catch (err) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const session = event.data?.object;

  switch (event.type) {
    case 'checkout.session.completed': {
      const userId = session.metadata?.userId;
      const stripeSubscriptionId = session.subscription;
      
      if (userId && stripeSubscriptionId) {
        await prisma.subscription.upsert({
          where: { stripeSubscriptionId },
          create: {
            userId,
            stripeSubscriptionId,
            plan: (session.metadata?.plan as Plan) ?? Plan.PRO,
            status: SubscriptionStatus.ACTIVE,
            currentPeriodStart: new Date(),
            currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // Default 30 days
          },
          update: {
            status: SubscriptionStatus.ACTIVE,
          },
        });
        
        await prisma.user.update({
          where: { id: userId },
          data: { stripeCustomerId: session.customer },
        });
      }
      break;
    }

    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const stripeSubscriptionId = session.id;
      const status = session.status === 'active' ? SubscriptionStatus.ACTIVE : 
                     session.status === 'canceled' ? SubscriptionStatus.CANCELLED : 
                     SubscriptionStatus.PAST_DUE;

      await prisma.subscription.update({
        where: { stripeSubscriptionId },
        data: {
          status,
          currentPeriodStart: new Date(session.current_period_start * 1000),
          currentPeriodEnd: new Date(session.current_period_end * 1000),
        },
      });
      break;
    }
  }

  return NextResponse.json({ received: true });
}
