'use server';

import { and, eq, ne, sql } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/server/db';
import { roobetLinks, users } from '@/server/db/schema';
import { requireUser } from '@/server/auth/session';
import { startVerification } from '@/server/kick/chat-verification';
import { autoApproveRoobet } from '@/server/services/admin';
import { findByReferralCode, REFERRAL_ERRORS, setReferrer } from '@/server/services/referrals';

/** Public-profile privacy. Unchecked boxes are absent from the form, so absence means off. */
export async function savePrivacy(formData: FormData): Promise<void> {
  const user = await requireUser();
  await db
    .update(users)
    .set({
      nameOnLeaderboards: formData.get('nameOnLeaderboards') === 'on',
      wagerPublic: formData.get('wagerPublic') === 'on',
      updatedAt: new Date(),
    })
    .where(eq(users.id, user.id));
  redirect('/me?saved=privacy');
}

/** Issue a `!verify CODE` code for linking Kick through chat. */
export async function requestKickCode(): Promise<void> {
  const user = await requireUser();
  const result = await startVerification(user.id);
  if (!result.ok) redirect(`/me/link?error=${encodeURIComponent(result.message)}`);
  redirect('/me/link');
}

// Roobet usernames: letters, digits, underscore, dot, dash; 3–32 chars.
const roobetUsername = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_.-]{3,32}$/, 'That doesn’t look like a Roobet username.');

/**
 * Submit (or resubmit after a rejection) a Roobet username. It's approved at once when
 * found under STZY, otherwise it goes to the admin queue.
 * An approved username is locked: only an owner can unlock it from the admin panel.
 */
export async function submitRoobetUsername(formData: FormData): Promise<void> {
  const user = await requireUser();
  // Submitted from the profile page or the linking page; go back where it came from.
  const page = formData.get('from') === 'me' ? '/me' : '/me/link';
  const parsed = roobetUsername.safeParse(formData.get('username'));
  if (!parsed.success) redirect(`${page}?error=${encodeURIComponent(parsed.error.issues[0].message)}`);

  const [existing] = await db.select().from(roobetLinks).where(eq(roobetLinks.userId, user.id)).limit(1);
  if (existing?.status === 'approved') redirect(`${page}?error=Your%20Roobet%20username%20is%20already%20approved%20and%20locked.`);

  // Already approved on another SteezySpins account: almost always the same person who signed in the other way
  // (Discord vs Telegram) and got a second account. Send them back to the first one instead of a second claim.
  const [holder] = await db
    .select({ userId: roobetLinks.userId })
    .from(roobetLinks)
    .where(
      and(
        sql`lower(${roobetLinks.requestedUsername}) = lower(${parsed.data})`,
        eq(roobetLinks.status, 'approved'),
        ne(roobetLinks.userId, user.id),
      ),
    )
    .limit(1);
  if (holder) redirect(`${page}?error=${encodeURIComponent(ROOBET_TAKEN)}`);

  const now = new Date();
  await db
    .insert(roobetLinks)
    .values({ userId: user.id, requestedUsername: parsed.data, status: 'pending' })
    .onConflictDoUpdate({
      target: roobetLinks.userId,
      set: { requestedUsername: parsed.data, status: 'pending', rejectReason: null, reviewedBy: null, reviewedAt: null, updatedAt: now },
    });
  // Found under STZY? Approved straight away; otherwise it waits for staff (and the sync retries it).
  const approved = await autoApproveRoobet(user.id).catch(() => false);
  redirect(`${page}?roobet=${approved ? 'approved' : 'submitted'}`);
}

const ROOBET_TAKEN =
  'That Roobet username is already linked to another SteezySpins account. If that’s you, log out, log in the way you did the first time (Discord or Telegram), then link this login from My profile. Or ask a mod to merge the two accounts.';

/** A member types the referral code of whoever sent them (only in their first days on the site). */
export async function addReferralCode(formData: FormData): Promise<void> {
  const user = await requireUser();
  const backTo = safeBack(String(formData.get('back') ?? ''));
  const code = String(formData.get('code') ?? '');
  const referrerId = await findByReferralCode(code);
  const result = referrerId ? await setReferrer(user.id, referrerId, 'code', user.id) : 'not_found';
  const [path, hash] = backTo.split('#');
  const q = result === 'ok' ? 'referral=added' : `referralError=${encodeURIComponent(REFERRAL_ERRORS[result])}`;
  redirect(`${path}${path.includes('?') ? '&' : '?'}${q}${hash ? `#${hash}` : ''}`);
}

const safeBack = (p: string) => (/^\/[a-z0-9/_-]*(#[a-z-]+)?$/i.test(p) ? p : '/me');
