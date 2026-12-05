// POST /api/auth/logout — destroys session cookie

import { NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const cookieHeader = request.headers.get('cookie') ?? '';
  const match = cookieHeader.match(/cr_session=([^;]+)/);
  if (match && match[1]) {
    await prisma.session.delete({ where: { id: match[1] } }).catch(() => {});
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set('cr_session', '', { maxAge: 0, path: '/' });
  return res;
}
