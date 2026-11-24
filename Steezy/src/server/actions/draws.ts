'use server';

/**
 * Admin actions for raffles and giveaways. Creating and editing needs `admin`;
 * opening, closing, drawing and marking prizes paid can be done by a `mod`
 * (so a mod can run the draw on stream).
 */
import { and, eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/server/db';
import { giveaways, giveawayWinners, raffles, raffleWinners } from '@/server/db/schema';
import { requireRole } from '@/server/auth/session';
import { audit } from '@/server/services/audit';
import { closeGiveaway, drawGiveaway, getGiveaway, openGiveaway, startGiveaway, stopRepeating } from '@/server/services/giveaways';
import { closeRaffle, deleteGrant, drawRaffle, getRaffle, grantTickets, newOverlayToken, openRaffleDraw } from '@/server/services/raffles';
import { findMember, REFERRAL_ERRORS, setReferrer } from '@/server/services/referrals';
import { parsePrizes } from '@/lib/prizes';

function back(path: string, params: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams(params)}`);
}
const str = (fd: FormData, key: string) => String(fd.get(key) ?? '').trim();
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must be YYYY-MM-DD');
const prizeList = z
  .string()
  .transform(parsePrizes)
  .refine((p) => p.prizes.length > 0, 'Add at least one prize')
  .refine((p) => p.prizes.length <= 50, 'At most 50 prizes')
  .refine((p) => p.prizes.every((n) => Number.isFinite(n) && n >= 0), 'Cash prizes must be dollar amounts');

/* -------------------------------------------------------------------- Raffles */

const RESERVED_SLUGS = new Set(['admin', 'api', 'me', 'login', 'raffles', 'giveaways', 'leaderboard', 'milestones', 'overlay', 'fair', 'r']);

const raffleForm = z
  .object({
    name: z.string().trim().min(1, 'Give the raffle a name').max(80),
    startDay: isoDay,
    endDay: isoDay,
    metric: z.enum(['wagered', 'weighted']),
    usdPerTicket: z.coerce.number().positive('Dollars per ticket must be above 0'),
    maxTicketsPerUser: z.coerce.number().int().min(0, 'Max tickets can’t be negative'),
    prizes: prizeList,
    referralTickets: z.boolean(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .transform((s) => s || null)
      .refine((s) => s === null || /^[a-z0-9-]{2,40}$/.test(s), 'Page address: letters, numbers and dashes only')
      .refine((s) => s === null || !RESERVED_SLUGS.has(s), 'That page address is taken by the site'),
  })
  .refine((v) => v.endDay >= v.startDay, 'The end date is before the start date');

export async function saveRaffle(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const id = str(fd, 'id');
  const path = id ? `/admin/raffles/${id}` : '/admin/raffles';
  const parsed = raffleForm.safeParse({
    name: str(fd, 'name'),
    startDay: str(fd, 'startDay'),
    endDay: str(fd, 'endDay'),
    // Raffles always count weighted wager (Roobet's own figure: low-edge games count for less).
    metric: 'weighted',
    usdPerTicket: str(fd, 'usdPerTicket'),
    maxTicketsPerUser: str(fd, 'maxTicketsPerUser') || '0',
    prizes: String(fd.get('prizes') ?? ''),
    referralTickets: fd.get('referralTickets') === 'on',
    slug: str(fd, 'slug'),
  });
  if (!parsed.success) back(path, { error: parsed.error.issues[0].message });
  const v = parsed.data;
  if (v.slug) {
    const [clash] = await db.select({ id: raffles.id }).from(raffles).where(eq(raffles.slug, v.slug)).limit(1);
    if (clash && clash.id !== id) back(path, { error: `Another raffle already uses /${v.slug}.` });
  }
  const values = {
    name: v.name,
    startsAt: new Date(`${v.startDay}T00:00:00.000Z`),
    endsAt: new Date(`${v.endDay}T23:59:59.999Z`),
    metric: v.metric,
    usdPerTicket: v.usdPerTicket,
    maxTicketsPerUser: v.maxTicketsPerUser,
    prizes: v.prizes.prizes,
    prizeLabels: v.prizes.labels,
    referralTickets: v.referralTickets,
    slug: v.slug,
  };

  if (id) {
    const before = await getRaffle(id);
    if (!before) back('/admin/raffles', { error: 'Raffle not found.' });
    // Once open, the rules are public and the seed is committed: they can't change.
    if (before.status !== 'draft') back(path, { error: 'Only a draft raffle can be edited.' });
    await db.update(raffles).set(values).where(eq(raffles.id, id));
    await audit(staff.id, 'raffle.update', 'raffle', id, before, values);
    back(path, { ok: 'Saved.' });
  }
  const [created] = await db.insert(raffles).values({ ...values, overlayToken: newOverlayToken() }).returning({ id: raffles.id });
  await audit(staff.id, 'raffle.create', 'raffle', created.id, null, values);
  back(`/admin/raffles/${created.id}`, { ok: 'Created as a draft. Open it when ready.' });
}

export async function raffleStep(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const id = str(fd, 'id');
  const step = str(fd, 'step');
  const path = `/admin/raffles/${id}`;
  const result =
    step === 'open' ? await openRaffleDraw(id, staff.id) : step === 'close' ? await closeRaffle(id, staff.id) : step === 'draw' ? await drawRaffle(id, staff.id) : 'bad';
  if (result !== 'ok') back(path, { error: `Can’t ${step} this raffle in its current state.` });
  back(path, { ok: { open: 'Open — seed fingerprint published.', close: 'Closed — tickets frozen.', draw: 'Drawn — winners picked and seed revealed.' }[step] ?? 'Done.' });
}

export async function markRafflePrizePaid(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const raffleId = str(fd, 'raffleId');
  const position = Number(str(fd, 'position'));
  await db
    .update(raffleWinners)
    .set({ paidAt: new Date() })
    .where(and(eq(raffleWinners.raffleId, raffleId), eq(raffleWinners.position, position)));
  await audit(staff.id, 'raffle.prize_paid', 'raffle', raffleId, null, { position });
  back(str(fd, 'back') || '/admin/payouts', { ok: 'Marked paid.' });
}

/* ------------------------------------------------------------------ Giveaways */

const giveawayForm = z.object({
  title: z.string().trim().min(1, 'Give it a title').max(80),
  prize: z.string().trim().max(120),
  raffleId: z.string().uuid().nullable(),
  raffleTicketCount: z.coerce.number().int().min(1, 'At least 1 ticket').max(100),
  rounds: z.coerce.number().int().min(1, 'At least 1 round').max(48, 'At most 48 rounds'),
  entryKeyword: z
    .string()
    .trim()
    .transform((s) => (s ? (s.startsWith('!') ? s : `!${s}`).toLowerCase() : null))
    .refine((s) => s === null || /^![a-z0-9_]{2,20}$/.test(s), 'Keyword must be like !join'),
  winnersCount: z.coerce.number().int().min(1).max(50),
  timerMinutes: z.coerce.number().int().min(1, 'Timer must be at least a minute').max(180, 'Timer can be at most 3 hours').nullable(),
  waitMinutes: z.coerce.number().int().min(0).max(180, 'The countdown can be at most 3 hours'),
  kickLinked: z.boolean(),
  roobetApproved: z.boolean(),
  minDiscordAgeDays: z.coerce.number().int().min(0),
  minWatchHours: z.coerce.number().min(0),
});

export async function saveGiveaway(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const id = str(fd, 'id');
  const path = id ? `/admin/giveaways/${id}` : '/admin/giveaways';
  const parsed = giveawayForm.safeParse({
    title: str(fd, 'title'),
    prize: str(fd, 'prize'),
    raffleId: str(fd, 'raffleId') || null,
    raffleTicketCount: str(fd, 'raffleTicketCount') || '1',
    rounds: str(fd, 'rounds') || '1',
    entryKeyword: str(fd, 'entryKeyword'),
    winnersCount: str(fd, 'winnersCount') || '1',
    timerMinutes: str(fd, 'timerMinutes') || null,
    waitMinutes: str(fd, 'waitMinutes') || '0',
    kickLinked: fd.get('kickLinked') === 'on',
    roobetApproved: fd.get('roobetApproved') === 'on',
    minDiscordAgeDays: str(fd, 'minDiscordAgeDays') || '0',
    minWatchHours: str(fd, 'minWatchHours') || '0',
  });
  if (!parsed.success) back(path, { error: parsed.error.issues[0].message });
  const v = parsed.data;
  const raffle = v.raffleId ? await getRaffle(v.raffleId) : null;
  if (v.raffleId && (!raffle || raffle.status === 'drawn')) back(path, { error: 'That raffle has already been drawn.' });
  if (v.rounds > 1 && !v.timerMinutes) back(path, { error: 'Several rounds need a join window: each round is drawn when it ends.' });
  if (v.waitMinutes && !v.timerMinutes) back(path, { error: 'A countdown needs a join window too, so the draw happens by itself.' });
  const prize = v.prize || (raffle ? `${v.raffleTicketCount} ${raffle.name} ticket${v.raffleTicketCount === 1 ? '' : 's'}` : '');
  if (!prize) back(path, { error: 'Describe the prize' });
  const values = {
    title: v.title,
    prize,
    raffleId: raffle?.id ?? null,
    raffleTicketCount: v.raffleTicketCount,
    rounds: v.rounds,
    entryKeyword: v.entryKeyword,
    winnersCount: v.winnersCount,
    // The close time is set from the timer when the giveaway opens.
    timerMinutes: v.timerMinutes,
    waitMinutes: v.waitMinutes || null,
    eligibility: {
      kickLinked: v.kickLinked,
      roobetApproved: v.roobetApproved,
      minDiscordAgeDays: v.minDiscordAgeDays || undefined,
      minWatchMinutes: v.minWatchHours ? Math.round(v.minWatchHours * 60) : undefined,
    },
  };

  if (id) {
    const before = await getGiveaway(id);
    if (!before) back('/admin/giveaways', { error: 'Giveaway not found.' });
    if (before.status !== 'draft') back(path, { error: 'Only a draft giveaway can be edited.' });
    await db.update(giveaways).set(values).where(eq(giveaways.id, id));
    await audit(staff.id, 'giveaway.update', 'giveaway', id, before, values);
    back(path, { ok: 'Saved.' });
  }
  const [created] = await db.insert(giveaways).values({ ...values, overlayToken: newOverlayToken() }).returning({ id: giveaways.id });
  await audit(staff.id, 'giveaway.create', 'giveaway', created.id, null, values);
  back(`/admin/giveaways/${created.id}`, { ok: 'Created as a draft. Open it on stream.' });
}

export async function giveawayStep(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const id = str(fd, 'id');
  const step = str(fd, 'step');
  const path = `/admin/giveaways/${id}`;
  const result =
    step === 'open'
      ? await startGiveaway(id, staff.id)
      : step === 'opennow'
        ? await openGiveaway(id, staff.id)
        : step === 'close'
          ? await closeGiveaway(id, staff.id)
          : step === 'draw'
            ? await drawGiveaway(id, staff.id)
            : 'bad';
  if (result !== 'ok') back(path, { error: `Can’t ${step} this giveaway in its current state.` });
  back(path, { ok: { opennow: 'Open — entries are being accepted.', open: 'Started.', close: 'Closed — entries frozen.', draw: 'Drawn — winner on the overlay now.' }[step] ?? 'Done.' });
}

/** Stop the remaining rounds after the one that's running. */
export async function stopGiveawayRepeat(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const id = str(fd, 'id');
  await stopRepeating(id, staff.id);
  back(`/admin/giveaways/${id}`, { ok: 'Remaining rounds cancelled. This round still finishes; no new one opens.' });
}

/* ------------------------------------------------------------ Raffle tickets */

const grantForm = z.object({
  raffleId: z.string().uuid(),
  member: z.string().trim().min(1, 'Type a member name'),
  tickets: z.coerce.number().int().refine((n) => n !== 0, 'Tickets can’t be 0').refine((n) => Math.abs(n) <= 1000, 'At most 1,000 at once'),
  source: z.enum(['stream', 'referral', 'manual']),
  reason: z.string().trim().min(2, 'Say why (it’s shown in the member’s ticket history)').max(120),
});

/** Give or remove tickets by hand (referral claims, stream giveaways won off-site, corrections). */
export async function giveRaffleTickets(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const raffleId = str(fd, 'raffleId');
  const path = `/admin/raffles/${raffleId}`;
  const parsed = grantForm.safeParse({
    raffleId,
    member: str(fd, 'member'),
    tickets: str(fd, 'tickets'),
    source: str(fd, 'source') || 'manual',
    reason: str(fd, 'reason'),
  });
  if (!parsed.success) back(path, { error: parsed.error.issues[0].message });
  const v = parsed.data;
  const found = await findMember(v.member);
  if (!found.userId) back(path, { error: found.problem ?? '' });
  const ok = await grantTickets({ raffleId, userId: found.userId, tickets: v.tickets, source: v.source, reason: v.reason, actorId: staff.id });
  if (!ok) back(path, { error: 'This raffle has been drawn, so tickets can’t change.' });
  back(path, { ok: `${v.tickets > 0 ? 'Gave' : 'Removed'} ${Math.abs(v.tickets)} ticket${Math.abs(v.tickets) === 1 ? '' : 's'} ${v.tickets > 0 ? 'to' : 'from'} ${v.member}.` });
}

export async function undoRaffleTickets(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const raffleId = str(fd, 'raffleId');
  const ok = await deleteGrant(str(fd, 'grantId'), staff.id);
  back(`/admin/raffles/${raffleId}`, ok ? { ok: 'Undone.' } : { error: 'Can’t undo after the draw.' });
}

/** Staff: record (or clear) who referred a member. */
export async function setMemberReferrer(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const backTo = str(fd, 'back') || '/admin/members';
  const member = await findMember(str(fd, 'member'));
  if (!member.userId) back(backTo, { error: member.problem ?? '' });
  const referrerText = str(fd, 'referrer');
  let referrerId: string | null = null;
  if (referrerText) {
    const r = await findMember(referrerText);
    if (!r.userId) back(backTo, { error: r.problem ?? '' });
    referrerId = r.userId;
  }
  const result = await setReferrer(member.userId, referrerId, 'staff', staff.id);
  if (result !== 'ok') back(backTo, { error: REFERRAL_ERRORS[result] });
  back(backTo, { ok: referrerId ? `${str(fd, 'member')} now counts as referred by ${referrerText}.` : `Cleared ${str(fd, 'member')}’s referrer.` });
}

/** Delete a raffle with its frozen tickets and winners. Admin only; kept in the audit log. */
export async function deleteRaffle(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const id = str(fd, 'id');
  const before = await getRaffle(id);
  if (!before) back('/admin/raffles', { error: 'Raffle not found.' });
  await db.delete(raffles).where(eq(raffles.id, id));
  await audit(staff.id, 'raffle.delete', 'raffle', id, before, null);
  back('/admin/raffles', { ok: `Deleted “${before.name}”.` });
}

/** Delete a giveaway with its entries and winners. Admin only; kept in the audit log. */
export async function deleteGiveaway(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const id = str(fd, 'id');
  const before = await getGiveaway(id);
  if (!before) back('/admin/giveaways', { error: 'Giveaway not found.' });
  await db.delete(giveaways).where(eq(giveaways.id, id));
  await audit(staff.id, 'giveaway.delete', 'giveaway', id, before, null);
  back('/admin/giveaways', { ok: `Deleted “${before.prize}”.` });
}

export async function markGiveawayPaid(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const giveawayId = str(fd, 'giveawayId');
  const position = Number(str(fd, 'position'));
  await db
    .update(giveawayWinners)
    .set({ paidAt: new Date() })
    .where(and(eq(giveawayWinners.giveawayId, giveawayId), eq(giveawayWinners.position, position)));
  await audit(staff.id, 'giveaway.prize_paid', 'giveaway', giveawayId, null, { position });
  back(str(fd, 'back') || '/admin/payouts', { ok: 'Marked paid.' });
}
