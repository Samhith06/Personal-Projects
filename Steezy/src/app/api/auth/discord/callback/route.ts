import { NextResponse, type NextRequest } from 'next/server';
import { features, siteUrl } from '@/lib/env';
import { exchangeDiscordCode, linkDiscord, upsertDiscordUser } from '@/server/auth/discord';
import { safeEqual, safeReturnTo, takeFlowCookie } from '@/server/auth/oauth';
import { createSession, getCurrentUser } from '@/server/auth/session';
import { recordFingerprint } from '@/server/services/fingerprints';
import { claimReferralCookie } from '@/server/services/referrals';

const linkError = (message: string) => NextResponse.redirect(siteUrl(`/me?error=${encodeURIComponent(message)}#accounts`));

/** Step 2 of Discord login: verify state, exchange the code server-side, then sign in (or link, from /me). */
export async function GET(request: NextRequest) {
  const linkFor = await takeFlowCookie('steezy_discord_link');
  const fail = (code: string) =>
    linkFor ? linkError('Couldn’t link Discord. Please try again.') : NextResponse.redirect(siteUrl(`/login?error=${code}`));
  if (!features.discordAuth) return fail('discord_unconfigured');

  const params = request.nextUrl.searchParams;
  if (params.get('error')) return fail('discord_denied');

  const expected = await takeFlowCookie('steezy_discord_state');
  const returnTo = safeReturnTo(await takeFlowCookie('steezy_return_to'));
  const code = params.get('code');
  if (!code || !safeEqual(expected, params.get('state'))) return fail('invalid_state');

  try {
    const profile = await exchangeDiscordCode(code);
    if (linkFor) {
      const user = await getCurrentUser();
      if (!user || user.id !== linkFor) return NextResponse.redirect(siteUrl('/login?returnTo=/me'));
      if (!(await linkDiscord(user.id, profile))) {
        return linkError('That Discord already has its own SteezySpins account. Ask a mod to merge the two accounts.');
      }
      return NextResponse.redirect(siteUrl('/me?discord=linked#accounts'));
    }
    const userId = await upsertDiscordUser(profile);
    await createSession(userId);
    await recordFingerprint(userId, request);
    await claimReferralCookie(userId);
  } catch (error) {
    console.error('[auth] Discord callback failed', error);
    return fail('discord_failed');
  }

  return NextResponse.redirect(siteUrl(returnTo));
}
