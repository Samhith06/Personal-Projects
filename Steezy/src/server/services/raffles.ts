/**
 * Raffles. A member's tickets come from up to four places:
 *
 *   - wager:    every `usdPerTicket` of weighted wager on Roobet under STZY in
 *               the window (needs an approved Roobet username);
 *   - referral: added by staff once they've checked a claim (the member messages
 *               a mod): every `usdPerTicket` each referred friend wagers. Pages
 *               show what each friend is worth so claims are easy to check;
 *   - stream:   tickets won in stream giveaways linked to the raffle;
 *   - manual:   staff adjustments, + or −, always with a reason.
 *
 * Wager tickets are worked out live from the Roobet sync and capped per member
 * (0 = no cap); referral, stream and manual tickets come on top.
 *
 *   draft → open (seed hash published) → closed (tickets frozen) → drawn (seed revealed)
 */
import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '@/server/db';
import { raffles, raffleTicketGrants, raffleTickets, raffleWinners, users } from '@/server/db/schema';
import { drawWinners, hashSeed, newSeed } from '@/lib/fair';
import { audit } from './audit';
import { personFields, publicName } from './people';
import { approvedRoobetUid, wagerTotalFor, wagerTotals, type Metric } from './wagers';

export type Raffle = typeof raffles.$inferSelect;

export const newOverlayToken = () => randomBytes(18).toString('base64url');

export async function getRaffle(id: string) {
  const [row] = await db.select().from(raffles).where(eq(raffles.id, id)).limit(1);
  return row ?? null;
}

export async function getRaffleBySlug(slug: string) {
  const [row] = await db.select().from(raffles).where(eq(raffles.slug, slug.toLowerCase())).limit(1);
  return row ?? null;
}

export async function getRaffleByToken(token: string) {
  const [row] = await db.select().from(raffles).where(eq(raffles.overlayToken, token)).limit(1);
  return row ?? null;
}

export async function listRaffles() {
  return db.select().from(raffles).orderBy(desc(raffles.startsAt));
}

/** Every open raffle, soonest to close first. */
export async function openRaffles() {
  return db.select().from(raffles).where(eq(raffles.status, 'open')).orderBy(asc(raffles.endsAt));
}

/** Raffles a stream giveaway can hand tickets out for (not yet drawn). */
export async function ticketableRaffles() {
  return db
    .select({ id: raffles.id, name: raffles.name, status: raffles.status })
    .from(raffles)
    .where(inArray(raffles.status, ['draft', 'open', 'closed']))
    .orderBy(desc(raffles.startsAt));
}

export async function pastRaffles(limit = 6) {
  return db
    .select()
    .from(raffles)
    .where(inArray(raffles.status, ['closed', 'drawn']))
    .orderBy(desc(raffles.endsAt))
    .limit(limit);
}

/** Prize per place: the item name or the cash amount, 1st first. */
export const rafflePrizeNames = (r: Pick<Raffle, 'prizes' | 'prizeLabels'>) =>
  r.prizes.map((amount, i) => ({ amount, label: r.prizeLabels[i]?.trim() || null }));

/** Wager (or referral) tickets for a dollar amount. */
export const ticketsForWager = (raffle: Pick<Raffle, 'usdPerTicket'>, wagered: number) => Math.max(0, Math.floor(wagered / raffle.usdPerTicket));

export type TicketRow = {
  userId: string;
  name: string;
  tickets: number;
  wagered: number;
  wagerTickets: number;
  referralTickets: number;
  streamTickets: number;
  manualTickets: number;
};

/** Grants (stream, referral, manual) per member. */
async function grantTotals(raffleId: string) {
  const rows = await db
    .select({
      userId: raffleTicketGrants.userId,
      stream: sql<number>`coalesce(sum(${raffleTicketGrants.tickets}) filter (where ${raffleTicketGrants.source} = 'stream'), 0)::int`,
      referral: sql<number>`coalesce(sum(${raffleTicketGrants.tickets}) filter (where ${raffleTicketGrants.source} = 'referral'), 0)::int`,
      manual: sql<number>`coalesce(sum(${raffleTicketGrants.tickets}) filter (where ${raffleTicketGrants.source} not in ('stream', 'referral')), 0)::int`,
    })
    .from(raffleTicketGrants)
    .where(eq(raffleTicketGrants.raffleId, raffleId))
    .groupBy(raffleTicketGrants.userId);
  return new Map(rows.map((r) => [r.userId, r]));
}

/** Combine the parts into a row: cap the wager tickets, never go below zero. */
function combine(raffle: Raffle, parts: { wagered: number; wagerRaw: number; referral: number; stream: number; manual: number }) {
  const cap = raffle.maxTicketsPerUser > 0 ? raffle.maxTicketsPerUser : Infinity;
  const wagerTickets = Math.min(cap, parts.wagerRaw);
  const tickets = Math.max(0, wagerTickets + parts.referral + parts.stream + parts.manual);
  return { wagered: parts.wagered, wagerTickets, referralTickets: parts.referral, streamTickets: parts.stream, manualTickets: parts.manual, tickets };
}

/**
 * What each member's wager in the window is worth to whoever referred them, by
 * member id. Per friend, so $900 + $900 from two friends is 0, not 1.
 */
export async function referralWorth(raffle: Raffle) {
  const totals = (await wagerTotals(raffle.startsAt, raffle.endsAt, raffle.metric as Metric)).filter((t) => t.userId && !t.blocked);
  return new Map(totals.map((t) => [t.userId!, { wagered: t.total, tickets: ticketsForWager(raffle, t.total) }]));
}

/** Live counts from wagers and grants. */
async function computeTickets(raffle: Raffle): Promise<TicketRow[]> {
  const totals = (await wagerTotals(raffle.startsAt, raffle.endsAt, raffle.metric as Metric)).filter((t) => t.userId);
  const wagerBy = new Map(totals.map((t) => [t.userId!, t]));

  const grants = await grantTotals(raffle.id);
  const ids = [...new Set([...wagerBy.keys(), ...grants.keys()])];
  if (!ids.length) return [];
  const people = await db
    .select({ id: users.id, blocked: users.blockedFromRewards, ...personFields })
    .from(users)
    .where(inArray(users.id, ids));

  return people
    .filter((p) => !p.blocked)
    .map((p) => {
      const w = wagerBy.get(p.id);
      const g = grants.get(p.id);
      const parts = combine(raffle, {
        wagered: w?.total ?? 0,
        wagerRaw: w ? ticketsForWager(raffle, w.total) : 0,
        referral: g?.referral ?? 0,
        stream: g?.stream ?? 0,
        manual: g?.manual ?? 0,
      });
      return { userId: p.id, name: publicName(p), ...parts };
    })
    .filter((t) => t.tickets > 0)
    .sort((a, b) => b.tickets - a.tickets || b.wagered - a.wagered);
}

/** Live ticket counts (draft/open), or the frozen snapshot (closed/drawn). */
export async function getTickets(raffle: Raffle): Promise<TicketRow[]> {
  if (raffle.status === 'closed' || raffle.status === 'drawn') {
    const rows = await db
      .select({
        userId: raffleTickets.userId,
        tickets: raffleTickets.tickets,
        wagered: raffleTickets.wagered,
        wagerTickets: raffleTickets.wagerTickets,
        referralTickets: raffleTickets.referralTickets,
        streamTickets: raffleTickets.streamTickets,
        manualTickets: raffleTickets.manualTickets,
        ...personFields,
      })
      .from(raffleTickets)
      .innerJoin(users, eq(users.id, raffleTickets.userId))
      .where(eq(raffleTickets.raffleId, raffle.id))
      .orderBy(desc(raffleTickets.tickets), desc(raffleTickets.wagered));
    return rows
      .filter((r) => r.tickets > 0)
      .map((r) => ({
        userId: r.userId,
        name: publicName(r),
        tickets: r.tickets,
        wagered: r.wagered,
        wagerTickets: r.wagerTickets,
        referralTickets: r.referralTickets,
        streamTickets: r.streamTickets,
        manualTickets: r.manualTickets,
      }));
  }
  return computeTickets(raffle);
}

export type MyReferral = { name: string; tickets: number; linked: boolean };

/** A member's own position: tickets by source, progress to the next wager ticket, who they referred. */
export async function myRaffleStatus(raffle: Raffle, userId: string, all?: TicketRow[]) {
  const rows = all ?? (await getTickets(raffle));
  const index = rows.findIndex((r) => r.userId === userId);
  const row = index >= 0 ? rows[index] : null;
  const uid = await approvedRoobetUid(userId);
  const wagered = row?.wagered ?? (uid ? await wagerTotalFor(uid, raffle.startsAt, raffle.endsAt, raffle.metric as Metric) : 0);
  const capped = raffle.maxTicketsPerUser > 0 && (row?.wagerTickets ?? 0) >= raffle.maxTicketsPerUser;
  const towardNext = wagered - Math.floor(wagered / raffle.usdPerTicket) * raffle.usdPerTicket;

  // The people this member referred, with what each one is worth so far. Staff add these as referral tickets
  // when the member claims them. No dollar amounts here: those are private.
  let referrals: MyReferral[] = [];
  if (raffle.referralTickets) {
    const friends = await db
      .select({ id: users.id, blocked: users.blockedFromRewards, ...personFields })
      .from(users)
      .where(eq(users.referrerId, userId));
    referrals = await Promise.all(
      friends.map(async (f) => {
        const fuid = await approvedRoobetUid(f.id);
        const w = fuid && !f.blocked ? await wagerTotalFor(fuid, raffle.startsAt, raffle.endsAt, raffle.metric as Metric) : 0;
        return { name: publicName(f), tickets: ticketsForWager(raffle, w), linked: Boolean(fuid) };
      }),
    );
    referrals.sort((a, b) => b.tickets - a.tickets);
  }

  const grants = await db
    .select({ tickets: raffleTicketGrants.tickets, source: raffleTicketGrants.source, reason: raffleTicketGrants.reason, at: raffleTicketGrants.createdAt })
    .from(raffleTicketGrants)
    .where(and(eq(raffleTicketGrants.raffleId, raffle.id), eq(raffleTicketGrants.userId, userId)))
    .orderBy(desc(raffleTicketGrants.createdAt))
    .limit(50);

  return {
    linked: Boolean(uid),
    rank: row ? index + 1 : null,
    tickets: row?.tickets ?? 0,
    wagerTickets: row?.wagerTickets ?? 0,
    referralTickets: row?.referralTickets ?? 0,
    streamTickets: row?.streamTickets ?? 0,
    manualTickets: row?.manualTickets ?? 0,
    wagered,
    capped,
    towardNext,
    referrals,
    grants,
  };
}

export async function getRaffleWinners(raffleId: string) {
  const rows = await db
    .select({
      position: raffleWinners.position,
      prize: raffleWinners.prize,
      prizeLabel: raffleWinners.prizeLabel,
      paidAt: raffleWinners.paidAt,
      userId: raffleWinners.userId,
      ...personFields,
    })
    .from(raffleWinners)
    .innerJoin(users, eq(users.id, raffleWinners.userId))
    .where(eq(raffleWinners.raffleId, raffleId))
    .orderBy(asc(raffleWinners.position));
  return rows.map((r) => ({ ...r, name: publicName(r) }));
}

/* ----------------------------------------------------------- ticket grants */

export type GrantSource = 'stream' | 'referral' | 'manual';

export type GrantInput = {
  raffleId: string;
  userId: string;
  tickets: number;
  source: GrantSource;
  reason: string | null;
  giveawayId?: string | null;
  actorId: string | null;
};

/**
 * Give (or take away, with a negative count) tickets. Works until the draw; on a
 * closed raffle the frozen snapshot is updated too. Returns false if the raffle
 * is already drawn, or the giveaway already paid this member.
 */
export async function grantTickets(input: GrantInput) {
  const raffle = await getRaffle(input.raffleId);
  if (!raffle || raffle.status === 'drawn' || !Number.isInteger(input.tickets) || input.tickets === 0) return false;
  const done = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(raffleTicketGrants)
      .values({
        raffleId: input.raffleId,
        userId: input.userId,
        tickets: input.tickets,
        source: input.source,
        reason: input.reason,
        giveawayId: input.giveawayId ?? null,
        createdBy: input.actorId,
      })
      .onConflictDoNothing()
      .returning({ id: raffleTicketGrants.id });
    if (!inserted.length) return false;
    if (raffle.status === 'closed') await adjustSnapshot(tx, raffle.id, input.userId, input.source, input.tickets);
    return true;
  });
  if (done) {
    await audit(input.actorId, 'raffle.tickets', 'raffle', input.raffleId, null, {
      userId: input.userId,
      tickets: input.tickets,
      source: input.source,
      reason: input.reason,
      giveawayId: input.giveawayId ?? null,
    });
  }
  return done;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Add a grant to a frozen row (creating it if the member had no tickets at close). */
async function adjustSnapshot(tx: Tx, raffleId: string, userId: string, source: GrantSource, delta: number) {
  const total = sql`greatest(0, ${raffleTickets.wagerTickets} + ${raffleTickets.referralTickets} + ${raffleTickets.streamTickets} + ${raffleTickets.manualTickets} + ${delta})`;
  const set =
    source === 'stream'
      ? { streamTickets: sql`${raffleTickets.streamTickets} + ${delta}`, tickets: total }
      : source === 'referral'
        ? { referralTickets: sql`${raffleTickets.referralTickets} + ${delta}`, tickets: total }
        : { manualTickets: sql`${raffleTickets.manualTickets} + ${delta}`, tickets: total };
  await tx
    .insert(raffleTickets)
    .values({
      raffleId,
      userId,
      tickets: Math.max(0, delta),
      streamTickets: source === 'stream' ? delta : 0,
      referralTickets: source === 'referral' ? delta : 0,
      manualTickets: source === 'manual' ? delta : 0,
    })
    .onConflictDoUpdate({
      target: [raffleTickets.raffleId, raffleTickets.userId],
      set,
    });
}

/** Undo a grant (before the draw). */
export async function deleteGrant(grantId: string, actorId: string | null) {
  const [g] = await db.select().from(raffleTicketGrants).where(eq(raffleTicketGrants.id, grantId)).limit(1);
  if (!g) return false;
  const raffle = await getRaffle(g.raffleId);
  if (!raffle || raffle.status === 'drawn') return false;
  await db.transaction(async (tx) => {
    await tx.delete(raffleTicketGrants).where(eq(raffleTicketGrants.id, grantId));
    if (raffle.status === 'closed') await adjustSnapshot(tx, raffle.id, g.userId, g.source === 'stream' || g.source === 'referral' ? g.source : 'manual', -g.tickets);
  });
  await audit(actorId, 'raffle.tickets_undo', 'raffle', g.raffleId, g, null);
  return true;
}

/** Every grant on a raffle, newest first, for staff. */
export async function listGrants(raffleId: string, limit = 200) {
  const staff = alias(users, 'staff');
  const rows = await db
    .select({
      id: raffleTicketGrants.id,
      tickets: raffleTicketGrants.tickets,
      source: raffleTicketGrants.source,
      reason: raffleTicketGrants.reason,
      giveawayId: raffleTicketGrants.giveawayId,
      at: raffleTicketGrants.createdAt,
      ...personFields,
      staffName: sql<string | null>`coalesce(${staff.discordUsername}, ${staff.telegramUsername})`,
    })
    .from(raffleTicketGrants)
    .innerJoin(users, eq(users.id, raffleTicketGrants.userId))
    .leftJoin(staff, eq(staff.id, raffleTicketGrants.createdBy))
    .where(eq(raffleTicketGrants.raffleId, raffleId))
    .orderBy(desc(raffleTicketGrants.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, name: r.kickUsername || r.discordUsername || r.telegramUsername || 'Member' }));
}

/* ------------------------------------------------------------- state changes */

export async function openRaffleDraw(id: string, actorId: string | null) {
  const raffle = await getRaffle(id);
  if (!raffle || raffle.status !== 'draft') return 'not_draft' as const;
  const seed = raffle.seed ?? newSeed();
  await db.update(raffles).set({ status: 'open', seed, seedHash: hashSeed(seed) }).where(eq(raffles.id, id));
  await audit(actorId, 'raffle.open', 'raffle', id, null, { seedHash: hashSeed(seed) });
  return 'ok' as const;
}

/** Freeze tickets. */
export async function closeRaffle(id: string, actorId: string | null) {
  const raffle = await getRaffle(id);
  if (!raffle || raffle.status !== 'open') return 'not_open' as const;
  const tickets = await computeTickets(raffle);
  const closed = await db.transaction(async (tx) => {
    const rows = await tx
      .update(raffles)
      .set({ status: 'closed' })
      .where(and(eq(raffles.id, id), eq(raffles.status, 'open')))
      .returning({ id: raffles.id });
    if (!rows.length) return false;
    await tx.delete(raffleTickets).where(eq(raffleTickets.raffleId, id));
    if (tickets.length) {
      await tx.insert(raffleTickets).values(
        tickets.map((t) => ({
          raffleId: id,
          userId: t.userId,
          tickets: t.tickets,
          wagered: t.wagered,
          wagerTickets: t.wagerTickets,
          referralTickets: t.referralTickets,
          streamTickets: t.streamTickets,
          manualTickets: t.manualTickets,
        })),
      );
    }
    return true;
  });
  if (!closed) return 'not_open' as const;
  await audit(actorId, 'raffle.close', 'raffle', id, null, {
    players: tickets.length,
    tickets: tickets.reduce((s, t) => s + t.tickets, 0),
  });
  return 'ok' as const;
}

/** Pick one different winner per prize with the committed seed, and reveal it. */
export async function drawRaffle(id: string, actorId: string | null) {
  const raffle = await getRaffle(id);
  if (!raffle || raffle.status !== 'closed' || !raffle.seed) return 'not_closed' as const;
  const entries = await db.select().from(raffleTickets).where(eq(raffleTickets.raffleId, id));
  const winners = drawWinners(
    raffle.seed,
    raffle.id,
    entries.map((e) => ({ id: e.userId, weight: e.tickets })),
    raffle.prizes.length,
  );
  const prizes = rafflePrizeNames(raffle);
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx
      .update(raffles)
      .set({ status: 'drawn', drawnAt: new Date() })
      .where(and(eq(raffles.id, id), eq(raffles.status, 'closed')))
      .returning({ id: raffles.id });
    if (!rows.length) return false;
    if (winners.length) {
      await tx
        .insert(raffleWinners)
        .values(winners.map((userId, i) => ({ raffleId: id, position: i + 1, userId, prize: prizes[i]?.amount ?? 0, prizeLabel: prizes[i]?.label ?? null })));
    }
    return true;
  });
  if (!claimed) return 'not_closed' as const;
  await audit(actorId, 'raffle.draw', 'raffle', id, null, { winners, seed: raffle.seed });
  return 'ok' as const;
}

/** Background job: close open raffles whose window has ended (the draw stays a manual, on-stream action). */
export async function closeEndedRaffles(now = new Date()) {
  const ended = await db
    .select({ id: raffles.id })
    .from(raffles)
    .where(and(eq(raffles.status, 'open'), lte(raffles.endsAt, now)));
  for (const r of ended) await closeRaffle(r.id, null);
  return ended.length;
}
