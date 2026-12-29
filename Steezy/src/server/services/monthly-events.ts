/**
 * Monthly Events: "Biggest multi" and "Biggest win", two slot races that start
 * over every calendar month (UTC). Admins switch each one on or off and set its
 * prize and minimum bet on /admin/events, and picks the day they start; until
 * then the page says "coming soon".
 *
 * Roobet reports one hit per player per UTC day: their highest multiplier, with
 * its game, bet and payout. So a bigger payout on a lower multiplier that day,
 * or a slot hit beaten by a house game, never reaches us and can't be counted.
 * The public page says so. Standings are computed from the stored days on every
 * read, so past months can always be looked up.
 */
import { eq, sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { roobetDailyWager, roobetLinks, settings, users } from '@/server/db/schema';
import { maskName } from '@/lib/format';
import { artFor, slotArt } from './slot-art';

const KEY = 'monthly_events';

export const EVENT_KEYS = ['multi', 'win'] as const;
export type EventKey = (typeof EVENT_KEYS)[number];
export type EventConfig = { on: boolean; prize: number; /** USD */ minBet: number };
export type EventSettings = Record<EventKey, EventConfig> & {
  /** First UTC day that counts, YYYY-MM-DD. */
  startsOn: string;
};

const DEFAULTS: EventSettings = {
  multi: { on: true, prize: 250, minBet: 0.2 },
  win: { on: true, prize: 250, minBet: 0.2 },
  startsOn: '2027-01-01',
};

export async function getEventSettings(): Promise<EventSettings> {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY)).limit(1);
  const saved = (row?.value ?? {}) as Partial<EventSettings>;
  return { multi: { ...DEFAULTS.multi, ...saved.multi }, win: { ...DEFAULTS.win, ...saved.win }, startsOn: saved.startsOn ?? DEFAULTS.startsOn };
}

export async function saveEventSettings(value: EventSettings) {
  await db
    .insert(settings)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
}

/** Whether to show Monthly Events in the menu. */
export async function eventsOn() {
  const s = await getEventSettings();
  return s.multi.on || s.win.on;
}

export type EventMonth = { key: string; name: string; startsAt: Date; endsAt: Date };

/** The calendar month (UTC) `offset` months from now; -1 is last month. */
export function eventMonth(offset = 0, now = new Date()): EventMonth {
  const startsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  return {
    key: startsAt.toISOString().slice(0, 7),
    name: startsAt.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    startsAt,
    endsAt: new Date(Date.UTC(startsAt.getUTCFullYear(), startsAt.getUTCMonth() + 1, 1) - 1),
  };
}

/** The month, cut to begin on `startsOn` when the events first start partway through it. */
export function countedMonth(month: EventMonth, startsOn: string): EventMonth {
  const first = new Date(`${startsOn}T00:00:00.000Z`);
  return first > month.startsAt && first <= month.endsAt ? { ...month, startsAt: first } : month;
}

/** True until the first counted day begins (UTC). */
export const comingSoon = (startsOn: string, now = new Date()) => now < new Date(`${startsOn}T00:00:00.000Z`);

export type EventStanding = {
  rank: number;
  roobetUid: string;
  /** Masked, like every name on the public boards. */
  displayName: string;
  /** The multiplier, or the payout in USD for the biggest win. */
  value: number;
  slot: string;
  /** Slot artwork, or null when the slot isn't in the catalog. */
  image: string | null;
  bet: number;
  /** UTC day it was hit, YYYY-MM-DD. */
  day: string;
};

type Row = { roobet_uid: string; username: string; day: string; value: number; bet: number; slot: string };

/**
 * Each player's best slot hit in the month, highest first; on a tie the earlier
 * day wins. Roobet's own games (keno, dice, mines…) have a `housegames:` id and
 * don't count, nor do bets under the minimum (compared in whole cents, as
 * crypto bets convert to amounts like $0.1998). Blocked members are left out.
 */
export async function eventStandings(event: EventKey, month: EventMonth, minBet: number): Promise<EventStanding[]> {
  const v = event === 'multi' ? sql`(d.highest_multiplier->>'multiplier')::float8` : sql`(d.highest_multiplier->>'payout')::float8`;
  const [found, art] = await Promise.all([
    db.execute(sql`
      select * from (
        select distinct on (d.roobet_uid)
          d.roobet_uid, d.username, d.day::text as day, ${v} as value,
          (d.highest_multiplier->>'wagered')::float8 as bet, d.highest_multiplier->>'gameTitle' as slot
        from ${roobetDailyWager} d
        left join ${roobetLinks} l on l.roobet_uid = d.roobet_uid and l.status = 'approved'
        left join ${users} u on u.id = l.user_id
        where d.day between ${month.startsAt.toISOString().slice(0, 10)} and ${month.endsAt.toISOString().slice(0, 10)}
          and ${v} > 0
          and round((d.highest_multiplier->>'wagered')::numeric, 2) >= ${minBet}
          and d.highest_multiplier->>'gameTitle' <> ''
          and coalesce(d.highest_multiplier->>'gameId', '') not like 'housegames:%'
          and u.blocked_from_rewards is not true
        order by d.roobet_uid, ${v} desc, d.day
      ) best
      order by value desc, day, roobet_uid
    `),
    slotArt(),
  ]);
  return (found.rows as Row[]).map((r, i) => ({
    rank: i + 1,
    roobetUid: r.roobet_uid,
    displayName: maskName(r.username),
    value: r.value,
    slot: r.slot,
    image: artFor(art, r.slot),
    bet: r.bet,
    day: r.day,
  }));
}
