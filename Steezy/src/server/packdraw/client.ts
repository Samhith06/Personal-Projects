/**
 * Packdraw affiliate API client.
 *
 * `GET /api/v1/affiliates/leaderboard?after&before&apiKey` returns every
 * referred player's wager total for that exact window. Checked against the live
 * API on 2026-12-24: rows carry userId, username, wagerAmount, isActive and
 * image (an internal id, not a URL, so it's left out). Anything we don't rely
 * on is optional.
 */
import { z } from 'zod';

const row = z.object({
  userId: z.coerce.string().min(1).nullish(),
  username: z.string().min(1),
  /** USD. */
  wagerAmount: z.coerce.number(),
  isActive: z.boolean().nullish().catch(null),
});

const response = z.object({
  /** When Packdraw worked the figures out. */
  asOf: z.string().nullish().catch(null),
  leaderboard: z.array(row),
});

export type PackdrawRow = { uid: string; username: string; wagered: number; active: boolean | null };

export type PackdrawReport = { asOf: Date | null; rows: PackdrawRow[] };

export type PackdrawConfig = { apiUrl: string; apiKey: string };

export async function fetchPackdrawLeaderboard(config: PackdrawConfig, start: Date, end: Date): Promise<PackdrawRow[]> {
  return (await fetchPackdrawReport(config, start, end)).rows;
}

export async function fetchPackdrawReport(config: PackdrawConfig, start: Date, end: Date): Promise<PackdrawReport> {
  const url = new URL(config.apiUrl);
  url.searchParams.set('after', start.toISOString());
  url.searchParams.set('before', end.toISOString());
  url.searchParams.set('apiKey', config.apiKey);

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  // Never put the URL in an error: it carries the key.
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Packdraw leaderboard request failed (${res.status}) ${body.slice(0, 200)}`);
  }

  // One row per player, in case the API ever lists someone twice.
  const data = response.parse(await res.json());
  const players = new Map<string, PackdrawRow>();
  for (const r of data.leaderboard) {
    const uid = r.userId ?? `name:${r.username.toLowerCase()}`;
    const seen = players.get(uid);
    players.set(uid, { uid, username: r.username, wagered: (seen?.wagered ?? 0) + r.wagerAmount, active: r.isActive ?? seen?.active ?? null });
  }
  const asOf = data.asOf ? new Date(data.asOf) : null;
  return { asOf: asOf && !Number.isNaN(asOf.getTime()) ? asOf : null, rows: [...players.values()] };
}
