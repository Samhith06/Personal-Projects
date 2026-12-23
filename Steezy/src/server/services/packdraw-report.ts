/**
 * Staff report: everyone Packdraw lists under STZY between two dates, straight
 * from its API. Nothing is saved, so leaderboards are unaffected.
 */
import 'server-only';
import { dayEnd, dayStart, type DayRange } from '@/lib/date-range';
import { fetchPackdrawReport, type PackdrawReport } from '@/server/packdraw/client';
import { packdrawConfigFromEnv } from '@/server/packdraw/sync';

export type PackdrawReportResult = ({ ok: true } & PackdrawReport) | { ok: false; error: string };

/** Kept briefly so paging and reloads don't ask Packdraw again. */
const CACHE_MS = 2 * 60_000;
const CACHE_MAX = 50;
const cache = new Map<string, { at: number; report: PackdrawReport }>();

/** Highest wager first. */
export async function packdrawReport(range: DayRange): Promise<PackdrawReportResult> {
  const cacheKey = `${range.from}:${range.to}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return { ok: true, ...hit.report };

  const config = packdrawConfigFromEnv();
  if (!config) return { ok: false, error: 'Packdraw isn’t set up on this server: PACKDRAW_API_KEY is missing.' };
  try {
    const report = await fetchPackdrawReport(config, dayStart(range.from), dayEnd(range.to));
    report.rows.sort((a, b) => b.wagered - a.wagered);
    cache.delete(cacheKey);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(cacheKey, { at: Date.now(), report });
    return { ok: true, ...report };
  } catch (error) {
    console.warn('[packdraw report] request failed', error);
    return { ok: false, error: 'Packdraw couldn’t be reached just now. Try again in a minute.' };
  }
}
