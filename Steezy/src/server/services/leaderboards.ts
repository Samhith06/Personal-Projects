/**
 * Monthly wager leaderboards, one per site (Roobet and Packdraw).
 *
 * A live board's standings are computed from the stored wagers on every read
 * (daily snapshots for Roobet, per-board totals for Packdraw); freezing writes them to `leaderboard_results` so the final
 * placings (and who gets paid) never move afterwards.
 *
 * Names: every player is shown masked (`Ma**ins`: first two letters, `**`, last three)
 * whether or not they linked an account here. Members still see their own
 * place through "your rank".
 */
import { and, asc, desc, eq, gt, gte, inArray, lte, sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { leaderboardResults, leaderboards, packdrawWagers, roobetDailyWager } from '@/server/db/schema';
import { maskName } from '@/lib/format';
import type { LeaderboardSite } from '@/lib/leaderboard-sites';
import { dayKey, wagerTotals, type Metric } from './wagers';
import { audit } from './audit';
import { boostBonusFor } from './wager-boosts';

export type Leaderboard = typeof leaderboards.$inferSelect;

export type Standing = {
  rank: number;
  /** The player's id on the board's site (a Packdraw id on Packdraw boards). */
  roobetUid: string;
  userId: string | null;
  displayName: string;
  wagered: number;
  prize: number;
  paidAt: Date | null;
  /** Highest double-points multiplier this player wagered under in the board (the "2×" badge), else null. */
  boost: number | null;
};

export async function getLeaderboard(id: string) {
  const [board] = await db.select().from(leaderboards).where(eq(leaderboards.id, id)).limit(1);
  return board ?? null;
}

/** A site's board to show on /leaderboard: the running one, else the most recently ended one. */
export async function currentLeaderboard(site: LeaderboardSite = 'roobet', now = new Date()) {
  const [running] = await db
    .select()
    .from(leaderboards)
    .where(and(eq(leaderboards.site, site), eq(leaderboards.status, 'live'), lte(leaderboards.startsAt, now)))
    .orderBy(desc(leaderboards.startsAt))
    .limit(1);
  if (running) return running;
  const [last] = await db
    .select()
    .from(leaderboards)
    .where(and(eq(leaderboards.site, site), inArray(leaderboards.status, ['frozen', 'published'])))
    .orderBy(desc(leaderboards.endsAt))
    .limit(1);
  return last ?? null;
}

export async function listLeaderboards() {
  return db.select().from(leaderboards).orderBy(desc(leaderboards.startsAt));
}

/** Everyone's wager in the board's window, both ways, and how many players it took. Packdraw has no weighted wager. */
export async function boardTotals(board: Leaderboard) {
  if (board.site === 'packdraw') {
    const [row] = await db
      .select({
        wagered: sql<number>`coalesce(sum(${packdrawWagers.wagered}), 0)::float8`,
        players: sql<number>`(count(*) filter (where ${packdrawWagers.wagered} > 0))::int`,
      })
      .from(packdrawWagers)
      .where(eq(packdrawWagers.leaderboardId, board.id));
    return { ...row, weighted: row.wagered };
  }
  const [row] = await db
    .select({
      weighted: sql<number>`coalesce(sum(${roobetDailyWager.weightedWagered}), 0)::float8`,
      wagered: sql<number>`coalesce(sum(${roobetDailyWager.wagered}), 0)::float8`,
      players: sql<number>`count(distinct ${roobetDailyWager.roobetUid}) filter (where ${roobetDailyWager.wagered} > 0)::int`,
    })
    .from(roobetDailyWager)
    .where(and(gte(roobetDailyWager.day, dayKey(board.startsAt)), lte(roobetDailyWager.day, dayKey(board.endsAt))));
  return row;
}

/**
 * Live standings computed from wagers, plus the extra from any double-points
 * windows in the board. Blocked members and players under the minimum are left out.
 */
export async function computeStandings(board: Leaderboard): Promise<Standing[]> {
  if (board.site === 'packdraw') return packdrawStandings(board);
  const [base, bonus] = await Promise.all([
    wagerTotals(board.startsAt, board.endsAt, board.metric as Metric),
    boostBonusFor(board.startsAt, board.endsAt, board.metric as Metric),
  ]);
  const totals = bonus.size
    ? base.map((t) => ({ ...t, total: t.total + (bonus.get(t.roobetUid)?.bonus ?? 0) })).sort((a, b) => b.total - a.total)
    : base;
  return totals
    .filter((t) => t.total > 0 && t.total >= board.minWager && !t.blocked)
    .map((t, i) => {
      return {
        rank: i + 1,
        roobetUid: t.roobetUid,
        userId: t.userId,
        displayName: maskName(t.roobetUsername),
        wagered: t.total,
        prize: board.prizes[i] ?? 0,
        paidAt: null,
        boost: bonus.get(t.roobetUid)?.multiplier ?? null,
      };
    });
}

/** Packdraw players aren't linked to members here, and double points is Roobet only. */
async function packdrawStandings(board: Leaderboard): Promise<Standing[]> {
  const rows = await db
    .select()
    .from(packdrawWagers)
    .where(and(eq(packdrawWagers.leaderboardId, board.id), gt(packdrawWagers.wagered, 0), gte(packdrawWagers.wagered, board.minWager)))
    .orderBy(desc(packdrawWagers.wagered), asc(packdrawWagers.packdrawUid));
  return rows.map((r, i) => ({
    rank: i + 1,
    roobetUid: r.packdrawUid,
    userId: null,
    displayName: maskName(r.username),
    wagered: r.wagered,
    prize: board.prizes[i] ?? 0,
    paidAt: null,
    boost: null,
  }));
}

export async function getStandings(board: Leaderboard): Promise<Standing[]> {
  if (board.status === 'frozen' || board.status === 'published') {
    const [rows, bonus] = await Promise.all([
      db.select().from(leaderboardResults).where(eq(leaderboardResults.leaderboardId, board.id)).orderBy(asc(leaderboardResults.rank)),
      board.site === 'packdraw' ? null : boostBonusFor(board.startsAt, board.endsAt, board.metric as Metric),
    ]);
    return rows.map((r) => ({
      rank: r.rank,
      roobetUid: r.roobetUid,
      userId: r.userId,
      displayName: r.displayName,
      wagered: r.wagered,
      prize: r.prize,
      paidAt: r.paidAt,
      boost: bonus?.get(r.roobetUid)?.multiplier ?? null,
    }));
  }
  return computeStandings(board);
}

/**
 * Staff only: each player's real Roobet username (the latest one the sync saw),
 * keyed by Roobet uid. Never pass these to public pages; they show masked names.
 */
export async function roobetNames(uids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(uids)];
  if (!unique.length) return new Map();
  const rows = await db
    .selectDistinctOn([roobetDailyWager.roobetUid], { uid: roobetDailyWager.roobetUid, username: roobetDailyWager.username })
    .from(roobetDailyWager)
    .where(inArray(roobetDailyWager.roobetUid, unique))
    .orderBy(roobetDailyWager.roobetUid, desc(roobetDailyWager.day));
  return new Map(rows.map((r) => [r.uid, r.username]));
}

/** Staff only, like `roobetNames`: real Packdraw usernames on the given boards, keyed by Packdraw id. */
async function packdrawNames(boardIds: string[]): Promise<Map<string, string>> {
  if (!boardIds.length) return new Map();
  const rows = await db
    .select({ uid: packdrawWagers.packdrawUid, username: packdrawWagers.username })
    .from(packdrawWagers)
    .where(inArray(packdrawWagers.leaderboardId, boardIds));
  return new Map(rows.map((r) => [r.uid, r.username]));
}

/** Staff only: the real usernames behind a board's standings, whichever site it's for. */
export async function playerNames(board: Leaderboard, standings: Standing[]): Promise<Map<string, string>> {
  return board.site === 'packdraw' ? packdrawNames([board.id]) : roobetNames(standings.map((s) => s.roobetUid));
}

export type PastWinner = {
  rank: number;
  roobetUid: string;
  /** Real username on the board's site (staff only); falls back to the masked name if the player has no wager rows left. */
  playerName: string;
  wagered: number;
  prize: number;
  paidAt: Date | null;
  deniedAt: Date | null;
};

/** Staff only: the prize winners of the given frozen/published boards, with real usernames, by board id. */
export async function pastWinners(boardIds: string[]): Promise<Map<string, PastWinner[]>> {
  const out = new Map<string, PastWinner[]>();
  if (!boardIds.length) return out;
  const rows = await db
    .select()
    .from(leaderboardResults)
    .where(and(inArray(leaderboardResults.leaderboardId, boardIds), gt(leaderboardResults.prize, 0)))
    .orderBy(asc(leaderboardResults.rank));
  const [roobet, packdraw] = await Promise.all([roobetNames(rows.map((r) => r.roobetUid)), packdrawNames(boardIds)]);
  for (const r of rows) {
    const list = out.get(r.leaderboardId) ?? [];
    list.push({
      rank: r.rank,
      roobetUid: r.roobetUid,
      playerName: packdraw.get(r.roobetUid) ?? roobet.get(r.roobetUid) ?? r.displayName,
      wagered: r.wagered,
      prize: r.prize,
      paidAt: r.paidAt,
      deniedAt: r.deniedAt,
    });
    out.set(r.leaderboardId, list);
  }
  return out;
}

/** Lock in the final standings. Idempotent: a frozen board keeps its first results. */
export async function freezeLeaderboard(id: string, actorId: string | null) {
  const board = await getLeaderboard(id);
  if (!board || board.status === 'frozen' || board.status === 'published') return board;

  const standings = await computeStandings(board);
  await db.transaction(async (tx) => {
    await tx.delete(leaderboardResults).where(eq(leaderboardResults.leaderboardId, id));
    if (standings.length) {
      await tx.insert(leaderboardResults).values(
        standings.map((s) => ({
          leaderboardId: id,
          rank: s.rank,
          roobetUid: s.roobetUid,
          userId: s.userId,
          displayName: s.displayName,
          wagered: s.wagered,
          prize: s.prize,
        })),
      );
    }
    await tx.update(leaderboards).set({ status: 'frozen' }).where(eq(leaderboards.id, id));
  });
  await audit(actorId, 'leaderboard.freeze', 'leaderboard', id, null, { entries: standings.length });
  return { ...board, status: 'frozen' };
}

/**
 * Called by the background job: freeze every live board whose window has ended,
 * except those in `hold` (their last wager pull failed; they're retried next run).
 */
export async function freezeEndedLeaderboards(hold: string[] = [], now = new Date()) {
  const ended = await db
    .select({ id: leaderboards.id })
    .from(leaderboards)
    .where(and(eq(leaderboards.status, 'live'), lte(leaderboards.endsAt, now)));
  const ready = ended.filter((b) => !hold.includes(b.id));
  for (const b of ready) await freezeLeaderboard(b.id, null);
  return ready.length;
}
