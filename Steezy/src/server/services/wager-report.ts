/**
 * Staff report: everyone who wagered under STZY between two dates.
 *
 * Asks Roobet for the whole range in one call rather than summing
 * `roobet_daily_wager`, because the stored days only go back as far as the
 * sync has run. The stored days are the fallback when Roobet can't be reached.
 *
 * Nothing is saved: leaderboards, milestones and raffles are unaffected.
 */
import 'server-only';
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { dayEnd, dayStart, type DayRange } from '@/lib/date-range';
import { db } from '@/server/db';
import { roobetDailyWager, roobetLinks, users } from '@/server/db/schema';
import { fetchRoobetStats } from '@/server/roobet/client';
import { roobetConfigFromEnv } from '@/server/roobet/sync';

type PlayerWager = { uid: string; username: string; wagered: number; weighted: number };

type LinkedMember = Pick<
  typeof users.$inferSelect,
  'discordUsername' | 'discordGlobalName' | 'telegramId' | 'telegramUsername' | 'telegramName' | 'kickUsername'
>;

export type WagerReport = {
  /** 'stored' means Roobet couldn't be reached, so days that were never synced are missing. */
  source: 'roobet' | 'stored';
  weighted: number;
  wagered: number;
  /** Highest weighted wager first. `member` is null when no approved link owns the account. */
  players: (PlayerWager & { member: LinkedMember | null })[];
};

/** Roobet's answers, kept briefly so sorting and paging don't ask again. */
const CACHE_MS = 2 * 60_000;
const CACHE_MAX = 50;
const cache = new Map<string, { at: number; rows: PlayerWager[] }>();

async function fromRoobet(range: DayRange): Promise<PlayerWager[] | null> {
  const cacheKey = `${range.from}:${range.to}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;

  const config = roobetConfigFromEnv();
  if (!config) return null;
  try {
    const stats = await fetchRoobetStats(config, dayStart(range.from), dayEnd(range.to));
    const rows = stats.map((r) => ({ uid: r.uid, username: r.username, wagered: r.wagered, weighted: r.weightedWagered }));
    cache.delete(cacheKey);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(cacheKey, { at: Date.now(), rows });
    return rows;
  } catch (error) {
    console.warn('[wager report] Roobet request failed', error);
    return null;
  }
}

async function fromStoredDays(range: DayRange): Promise<PlayerWager[]> {
  return db
    .select({
      uid: roobetDailyWager.roobetUid,
      username: sql<string>`(array_agg(${roobetDailyWager.username} order by ${roobetDailyWager.day} desc))[1]`,
      wagered: sql<number>`sum(${roobetDailyWager.wagered})::float8`,
      weighted: sql<number>`sum(${roobetDailyWager.weightedWagered})::float8`,
    })
    .from(roobetDailyWager)
    .where(and(gte(roobetDailyWager.day, range.from), lte(roobetDailyWager.day, range.to)))
    .groupBy(roobetDailyWager.roobetUid)
    .orderBy(desc(sql`4`));
}

export async function wagerReport(range: DayRange): Promise<WagerReport> {
  const live = await fromRoobet(range);
  const rows = (live ?? (await fromStoredDays(range))).filter((r) => r.wagered > 0);

  const links = rows.length
    ? await db
        .select({
          uid: roobetLinks.roobetUid,
          discordUsername: users.discordUsername,
          discordGlobalName: users.discordGlobalName,
          telegramId: users.telegramId,
          telegramUsername: users.telegramUsername,
          telegramName: users.telegramName,
          kickUsername: users.kickUsername,
        })
        .from(roobetLinks)
        .innerJoin(users, eq(users.id, roobetLinks.userId))
        .where(and(eq(roobetLinks.status, 'approved'), inArray(roobetLinks.roobetUid, rows.map((r) => r.uid))))
    : [];
  const members = new Map(links.map(({ uid, ...member }) => [uid, member]));

  return {
    source: live ? 'roobet' : 'stored',
    weighted: rows.reduce((sum, r) => sum + r.weighted, 0),
    wagered: rows.reduce((sum, r) => sum + r.wagered, 0),
    players: rows.map((r) => ({ ...r, member: members.get(r.uid) ?? null })).sort((a, b) => b.weighted - a.weighted),
  };
}
