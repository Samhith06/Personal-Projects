import { NextResponse, type NextRequest } from 'next/server';
import { features, siteUrl } from '@/lib/env';
import { discordAuthorizeUrl } from '@/server/auth/discord';
import { randomToken, safeReturnTo, setFlowCookie } from '@/server/auth/oauth';
import { getCurrentUser } from '@/server/auth/session';

/**
 * Step 1 of Discord login: issue state, remember where to return, redirect.
 * `link=1` (from /me) attaches Discord to the signed-in account instead of
 * signing in, so a Telegram member doesn't end up with a second account.
 */
export async function GET(request: NextRequest) {
  if (!features.discordAuth) return NextResponse.redirect(siteUrl('/login?error=discord_unconfigured'));

  const state = randomToken();
  await setFlowCookie('steezy_discord_state', state);
  if (request.nextUrl.searchParams.get('link') === '1') {
    const user = await getCurrentUser();
    if (!user) return NextResponse.redirect(siteUrl('/login?returnTo=/me'));
    // Bound to this account: the callback only links if the same member is still signed in.
    await setFlowCookie('steezy_discord_link', user.id);
  }
  await setFlowCookie('steezy_return_to', safeReturnTo(request.nextUrl.searchParams.get('returnTo')));
  return NextResponse.redirect(discordAuthorizeUrl(state));
}
