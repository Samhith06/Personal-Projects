/**
 * Packdraw wager sync.
 *
 * Unlike Roobet's, this API takes an exact window, so each board's totals are
 * pulled whole and replace what we had. Boards that just ended are still
 * `live` here, so they get one last pull before they are frozen.
 */
import { and, eq, inArray, lte } from 'drizzle-orm';
import { db } from '@/server/db';
import { leaderboards, packdrawWagers, syncState } from '@/server/db/schema';
import { fetchPackdrawLeaderboard, type PackdrawConfig } from './client';

export function packdrawConfigFromEnv(): PackdrawConfig | null {
  const apiKey = process.env.PACKDRAW_API_KEY?.trim();
  if (!apiKey) return null;
  return { apiUrl: process.env.PACKDRAW_API_URL?.trim() || 'https://packdraw.com/api/v1/affiliates/leaderboard', apiKey };
}

type Window = { id: string; startsAt: Date; endsAt: Date };

/** Pull one board's window and replace its stored totals. Throws when the API fails; the old totals then stay. */
export async function syncPackdrawBoard(board: Window, config = packdrawConfigFromEnv()) {
  if (!config) throw new Error('PACKDRAW_API_KEY is not set');
  const rows = board.startsAt > new Date() ? [] : await fetchPackdrawLeaderboard(config, board.startsAt, board.endsAt);
  await db.transaction(async (tx) => {
    await tx.delete(packdrawWagers).where(eq(packdrawWagers.leaderboardId, board.id));
    if (rows.length) {
      await tx
        .insert(packdrawWagers)
        .values(rows.map((r) => ({ leaderboardId: board.id, packdrawUid: r.uid, username: r.username, wagered: r.wagered })));
    }
  });
  const now = new Date();
  await db
    .insert(syncState)
    .values({ key: 'packdraw', lastRunAt: now, lastOkAt: now, lastError: null, detail: { rows: rows.length } })
    .onConflictDoUpdate({ target: syncState.key, set: { lastRunAt: now, lastOkAt: now, lastError: null, detail: { rows: rows.length } } });
  return rows.length;
}

/**
 * Every Packdraw board that has started and isn't final. `failed` lists the
 * boards whose pull didn't work, so they aren't frozen on old numbers.
 */
export async function syncPackdrawBoards() {
  const boards = await db
    .select({ id: leaderboards.id, startsAt: leaderboards.startsAt, endsAt: leaderboards.endsAt })
    .from(leaderboards)
    .where(and(eq(leaderboards.site, 'packdraw'), inArray(leaderboards.status, ['draft', 'live']), lte(leaderboards.startsAt, new Date())));

  const failed: string[] = [];
  let rows = 0;
  let error: string | null = null;
  for (const board of boards) {
    try {
      rows += await syncPackdrawBoard(board);
    } catch (e) {
      failed.push(board.id);
      error = e instanceof Error ? e.message : String(e);
    }
  }
  if (error) {
    const now = new Date();
    await db
      .insert(syncState)
      .values({ key: 'packdraw', lastRunAt: now, lastError: error })
      .onConflictDoUpdate({ target: syncState.key, set: { lastRunAt: now, lastError: error } });
  }
  return { boards: boards.length, rows, failed, error };
}
