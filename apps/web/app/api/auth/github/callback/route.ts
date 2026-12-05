// GET /api/auth/github/callback — handles GitHub OAuth return redirect.

import { NextResponse } from 'next/server';
import { exchangeCodeForToken, fetchGithubUserProfile, authenticateGithubUser } from '@/lib/auth';
import { prisma } from '@commit-replay/database';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  const cookieHeader = request.headers.get('cookie') ?? '';
  const cookies = Object.fromEntries(
    cookieHeader.split(';').map((c) => {
      const [k, ...v] = c.trim().split('=');
      return [k, v.join('=')];
    }),
  );
  const expectedState = cookies['cr_oauth_state'];

  if (error) {
    return NextResponse.redirect(new URL(`/?auth_error=${encodeURIComponent(error)}`, request.url));
  }

  if (!code || !state || state !== expectedState) {
    return NextResponse.redirect(new URL('/?auth_error=invalid_state', request.url));
  }

  try {
    const accessToken = await exchangeCodeForToken(code);
    const ghUser = await fetchGithubUserProfile(accessToken);
    const { sessionId } = await authenticateGithubUser(ghUser, accessToken);

    const res = NextResponse.redirect(new URL('/', request.url));
    res.cookies.set('cr_session', sessionId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60,
      path: '/',
    });
    res.cookies.set('cr_oauth_state', '', { maxAge: 0, path: '/' });
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Authentication failed';
    return NextResponse.redirect(new URL(`/?auth_error=${encodeURIComponent(msg)}`, request.url));
  }
}
