import { NextResponse, type NextRequest } from 'next/server';
import { siteUrl } from '@/lib/env';
import { getCurrentUser } from '@/server/auth/session';
import { findByReferralCode, rememberReferralCode, setReferrer } from '@/server/services/referrals';

/**
 * Referral link: `/r/<code>`. A logged-in visitor is linked to the referrer
 * now; anyone else keeps the code in a cookie that's claimed when they log in.
 * Either way they land on the Christmas raffle page (or `?to=` on the site).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const to = request.nextUrl.searchParams.get('to');
  const dest = to && /^\/[a-z0-9/_-]*$/i.test(to) ? to : '/christmas';
  const referrerId = await findByReferralCode(code);
  if (!referrerId) return NextResponse.redirect(siteUrl(dest));
  const user = await getCurrentUser();
  if (user) await setReferrer(user.id, referrerId, 'link', user.id);
  else await rememberReferralCode(code);
  return NextResponse.redirect(siteUrl(dest));
}
