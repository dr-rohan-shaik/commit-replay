// GET /api/auth/github — initiates GitHub OAuth flow.
// If GITHUB_CLIENT_ID is not configured, logs in as the demo workspace immediately for smooth developer experience.

import { NextResponse } from 'next/server';
import { prisma } from '@commit-replay/database';
import { getAuthLoginUrl, getGithubConfig } from '@/lib/auth';
import { getDemoWorkspace } from '@/lib/workspace';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const config = getGithubConfig();

  if (!config.enabled) {
    // Dev fallback: authenticate as demo workspace user and redirect home
    try {
      const demo = await getDemoWorkspace();
      const session = await prisma.session.create({
        data: {
          userId: demo.userId,
          expires: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
        select: { id: true },
      });

      const res = NextResponse.redirect(new URL('/', request.url));
      res.cookies.set('cr_session', session.id, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 30 * 24 * 60 * 60,
        path: '/',
      });
      return res;
    } catch (err) {
      console.error('[auth] demo session creation failed:', err instanceof Error ? err.message : err);
      // Fallback: redirect home with a guest session cookie (no DB session needed)
      const res = NextResponse.redirect(new URL('/', request.url));
      res.cookies.set('cr_session', 'guest-session-fallback', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 30 * 24 * 60 * 60,
        path: '/',
      });
      return res;
    }
  }

  const { url, state } = getAuthLoginUrl();
  const res = NextResponse.redirect(url);
  res.cookies.set('cr_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 10 * 60, // 10 minutes
    path: '/',
  });
  return res;
}
