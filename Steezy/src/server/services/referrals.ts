/**
 * Member-to-member referrals. Roobet's affiliate API can't say who sent a player
 * to code STZY, so the site records it:
 *
 *   - a referral link (`/r/<code>`) leaves a cookie that is claimed at login, or
 *     straight away if the visitor is already logged in;
 *   - a member can type a referral code themselves, but only in their first
 *     REFERRAL_WINDOW_DAYS on the site (so existing members can't hand each
 *     other free referral tickets);
 *   - staff can set or clear anyone's referrer at any time.
 *
 * A referrer is set once; only staff can change it afterwards.
 */
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/server/db';
import { roobetLinks, users } from '@/server/db/schema';
import { env } from '@/lib/env';
import { audit } from './audit';
import { personFields, publicName } from './people';

export const REFERRAL_COOKIE = 'steezy_ref';
export const REFERRAL_WINDOW_DAYS = 14;
const CODE_RE = /^[a-z0-9_]{3,24}$/;

export const normalizeCode = (code: string) => code.trim().toLowerCase().replace(/^@/, '');

function baseCode(u: { kickUsername: string | null; discordUsername: string | null; telegramUsername: string | null }) {
  const raw = (u.kickUsername || u.discordUsername || u.telegramUsername || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
  return raw.length >= 3 ? raw.slice(0, 20) : `stz${randomBytes(3).toString('hex')}`;
}

/** The member's referral code, made on first use from their Kick (or Discord/Telegram) name. */
export async function ensureReferralCode(userId: string) {
  const [u] = await db
    .select({ code: users.referralCode, kickUsername: users.kickUsername, discordUsername: users.discordUsername, telegramUsername: users.telegramUsername })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!u) return null;
  if (u.code) return u.code;
  const base = baseCode(u);
  for (let i = 0; i < 6; i++) {
    const code = i === 0 ? base : `${base.slice(0, 18)}${Math.floor(Math.random() * 900 + 100)}`;
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.referralCode, code)).limit(1);
    if (taken) continue;
    const updated = await db
      .update(users)
      .set({ referralCode: code })
      .where(and(eq(users.id, userId), sql`${users.referralCode} is null`))
      .returning({ code: users.referralCode })
      .catch(() => []);
    if (updated.length) return code;
    // Lost a race (with ourselves in another tab, or a unique clash): read back whatever won.
    const [again] = await db.select({ code: users.referralCode }).from(users).where(eq(users.id, userId)).limit(1);
    if (again?.code) return again.code;
  }
  return null;
}

export async function findByReferralCode(code: string) {
  const c = normalizeCode(code);
  if (!CODE_RE.test(c)) return null;
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.referralCode, c)).limit(1);
  return row?.id ?? null;
}

/**
 * Find one member from what staff type: a referral code, Kick name, Discord
 * username or Telegram @username (case-insensitive). Ambiguous = null.
 */
export async function findMember(query: string) {
  const q = normalizeCode(query);
  if (!q) return { userId: null, problem: 'Type a member name.' } as const;
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(
      sql`lower(coalesce(${users.referralCode}, '')) = ${q} or lower(coalesce(${users.kickUsername}, '')) = ${q}
        or lower(coalesce(${users.discordUsername}, '')) = ${q} or lower(coalesce(${users.telegramUsername}, '')) = ${q}`,
    )
    .limit(3);
  if (!rows.length) return { userId: null, problem: `No member called “${query}”. Use their Kick, Discord or Telegram name.` } as const;
  if (rows.length > 1) return { userId: null, problem: `More than one member matches “${query}”. Use their Discord username.` } as const;
  return { userId: rows[0].id, problem: null } as const;
}

export type ReferralMethod = 'link' | 'code' | 'staff';
export type SetReferrerResult = 'ok' | 'self' | 'loop' | 'already' | 'too_late' | 'not_found' | 'blocked';

/** Record that `referrerId` referred `userId`. Members get one go, early on; staff can always override. */
export async function setReferrer(userId: string, referrerId: string | null, method: ReferralMethod, actorId: string | null): Promise<SetReferrerResult> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return 'not_found';
  if (method !== 'staff') {
    if (user.referrerId) return 'already';
    if (Date.now() - user.createdAt.getTime() > REFERRAL_WINDOW_DAYS * 86_400_000) return 'too_late';
    if (user.blockedFromRewards) return 'blocked';
  }
  if (referrerId) {
    if (referrerId === userId) return 'self';
    // Walk up the referrer's chain: A can't be referred by someone A referred.
    let cursor: string | null = referrerId;
    for (let i = 0; cursor && i < 25; i++) {
      const [row]: { referrerId: string | null }[] = await db.select({ referrerId: users.referrerId }).from(users).where(eq(users.id, cursor)).limit(1);
      if (!row) return 'not_found';
      if (row.referrerId === userId) return 'loop';
      cursor = row.referrerId;
    }
  }
  if (user.referrerId === referrerId) return 'ok';
  await db
    .update(users)
    .set({ referrerId, referredAt: referrerId ? new Date() : null })
    .where(eq(users.id, userId));
  await audit(actorId, 'member.referrer', 'user', userId, { referrerId: user.referrerId }, { referrerId, method });
  return 'ok';
}

export const REFERRAL_ERRORS: Record<Exclude<SetReferrerResult, 'ok'>, string> = {
  self: 'You can’t use your own referral code.',
  loop: 'That member was referred by you, so they can’t be your referrer.',
  already: 'You already have a referrer.',
  too_late: `Referral codes can only be added in your first ${REFERRAL_WINDOW_DAYS} days on SteezySpins.`,
  not_found: 'No member has that referral code.',
  blocked: 'Your account can’t take part in rewards right now.',
};

/** `/r/<code>` → remember the code until the visitor logs in (30 days). */
export async function rememberReferralCode(code: string) {
  const jar = await cookies();
  jar.set(REFERRAL_COOKIE, normalizeCode(code), { httpOnly: true, sameSite: 'lax', secure: env.isProd, path: '/', maxAge: 30 * 86_400 });
}

/** After login: apply a remembered referral link, once. Never throws. */
export async function claimReferralCookie(userId: string) {
  try {
    const jar = await cookies();
    const code = jar.get(REFERRAL_COOKIE)?.value;
    if (!code) return;
    jar.delete(REFERRAL_COOKIE);
    const referrerId = await findByReferralCode(code);
    if (referrerId) await setReferrer(userId, referrerId, 'link', userId);
  } catch (error) {
    console.warn('[referrals] could not apply referral link', error);
  }
}

/** The member's referrer (public name) and the people they referred. */
export async function referralSummary(userId: string) {
  const [me] = await db.select({ referrerId: users.referrerId, createdAt: users.createdAt, referralCode: users.referralCode }).from(users).where(eq(users.id, userId)).limit(1);
  if (!me) return null;
  const [referrer] = me.referrerId ? await db.select(personFields).from(users).where(eq(users.id, me.referrerId)).limit(1) : [];
  const canAddReferrer = !me.referrerId && Date.now() - me.createdAt.getTime() <= REFERRAL_WINDOW_DAYS * 86_400_000;
  return { referrerName: referrer ? publicName(referrer) : null, canAddReferrer, code: me.referralCode };
}

/** Every recorded referral, newest first, for staff. */
export async function listReferrals(limit = 300) {
  const referrer = alias(users, 'referrer');
  const rows = await db
    .select({
      userId: users.id,
      referredAt: users.referredAt,
      ...personFields,
      referrerId: referrer.id,
      referrerKick: referrer.kickUsername,
      referrerDiscord: referrer.discordUsername,
      referrerTelegram: referrer.telegramUsername,
      roobetStatus: roobetLinks.status,
    })
    .from(users)
    .innerJoin(referrer, eq(referrer.id, users.referrerId))
    .leftJoin(roobetLinks, eq(roobetLinks.userId, users.id))
    .where(isNotNull(users.referrerId))
    .orderBy(desc(users.referredAt))
    .limit(limit);
  return rows.map((r) => ({
    userId: r.userId,
    name: r.kickUsername || r.discordUsername || (r.telegramUsername ? `@${r.telegramUsername}` : r.telegramName) || 'Member',
    referrerId: r.referrerId,
    referrerName: r.referrerKick || r.referrerDiscord || (r.referrerTelegram ? `@${r.referrerTelegram}` : 'Member'),
    referredAt: r.referredAt,
    roobetApproved: r.roobetStatus === 'approved',
  }));
}
