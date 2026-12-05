// POST /api/billing/checkout — creates a Stripe Checkout Session for upgrading.
//
// When STRIPE_SECRET_KEY is configured, this calls the Stripe REST API directly
// (no SDK dependency). Without a key, it returns a 503 with a clear message so
// the UI can explain that billing isn't configured in this environment.

import { NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { Plan } from '@commit-replay/database';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const BodySchema = z.object({
  plan: z.enum(['PRO', 'TEAM', 'ENTERPRISE']),
});

const PRICE_IDS: Record<string, string | undefined> = {
  PRO: process.env.STRIPE_PRICE_PRO,
  TEAM: process.env.STRIPE_PRICE_TEAM,
  ENTERPRISE: process.env.STRIPE_PRICE_ENTERPRISE,
};

export async function POST(request: Request) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    return NextResponse.json(
      { error: 'Billing is not configured in this environment (STRIPE_SECRET_KEY missing).' },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'invalid plan' }, { status: 400 });
  }
  const plan = parsed.data.plan as Plan;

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

  const priceId = PRICE_IDS[plan];
  if (!priceId) {
    return NextResponse.json({ error: `No price configured for plan ${plan}` }, { status: 400 });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;

  const params = new URLSearchParams({
    mode: 'subscription',
    'line_items[0][price]': priceId,
    'line_items[0][quantity]': '1',
    success_url: `${appUrl}/billing?checkout=success`,
    cancel_url: `${appUrl}/billing?checkout=cancelled`,
    'metadata[userId]': session.user.id,
    'metadata[plan]': plan,
    customer_email: session.user.email,
  });

  try {
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${secretKey}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
    if (!res.ok) {
      const text = await res.text();
      return NextResponse.json({ error: `Stripe error: ${text.slice(0, 200)}` }, { status: 502 });
    }
    const data = (await res.json()) as { url?: string };
    if (!data.url) {
      return NextResponse.json({ error: 'Stripe did not return a checkout URL' }, { status: 502 });
    }
    return NextResponse.json({ url: data.url });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'checkout failed' },
      { status: 502 },
    );
  }
}
