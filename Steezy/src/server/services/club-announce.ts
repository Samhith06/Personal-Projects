/**
 * Hall of Fame club posts for the Telegram group.
 *
 * After each Roobet sync we look for hits that reached a win club (100× and
 * up) and post each one once. What has been posted is kept in `sync_state`
 * under `club-announce`, as the club floor reached per player and day: Roobet
 * reports one best multiplier per player per day, so a bigger hit later the
 * same day is only posted again if it reaches a higher club. The first run
 * only records what's already there, so switching this on doesn't flood the
 * group. Names and amounts follow the Hall of Fame page's privacy rules.
 */
import { eq } from 'drizzle-orm';
import { db } from '@/server/db';
import { syncState } from '@/server/db/schema';
import { env, siteUrl } from '@/lib/env';
import { formatBet, formatUsd } from '@/lib/format';
import { CLUBS, recentClubHits, type RecentHit } from './hall-of-fame';

const KEY = 'club-announce';

/** The regular sync re-pulls today and yesterday (UTC); one more day covers a run that failed around midnight. */
const WINDOW_DAYS = 3;

/** Club floor already announced, by `<roobet uid>|<day>`. */
type Seen = Record<string, number>;

const clubFor = (multiplier: number) => CLUBS.find((c) => multiplier >= c.min);

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One post, in Telegram's HTML format. */
export function clubMessage(hit: RecentHit, club: (typeof CLUBS)[number]) {
  const multi = `${hit.multiplier.toLocaleString('en-US', { maximumFractionDigits: 1 })}×`;
  const headline =
    club.key === 'mega'
      ? `🚨 <b>MEGA WIN!</b> <b>${html(hit.name)}</b> just hit <b>${multi}</b>!`
      : `🏆 <b>${html(hit.name)}</b> just joined <b>${club.title.replace(/^The/, 'the')}</b>!`;
  const lines = [headline, '', `🎰 ${html(hit.gameTitle)}`, `💥 <b>${multi}</b>`];
  if (hit.payout !== null) lines.push(`💰 ${hit.wagered !== null ? `${formatBet(hit.wagered)} bet → ` : ''}<b>${formatUsd(hit.payout)}</b>`);
  return lines.join('\n');
}

async function send(text: string) {
  let res: Response;
  try {
    res = await fetch(`https://api.telegram.org/bot${env.telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: env.telegramWinsChatId,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [[{ text: 'See the Hall of Fame', url: siteUrl('/hall-of-fame') }]] },
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    // The request URL holds the bot token, so only the error's name goes any further.
    throw new Error(`Telegram request failed (${error instanceof Error ? error.name : 'unknown error'})`);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { description?: string } | null;
    throw new Error(`Telegram returned ${res.status}${body?.description ? `: ${body.description}` : ''}`);
  }
}

async function save(seen: Seen) {
  const now = new Date();
  await db
    .insert(syncState)
    .values({ key: KEY, lastRunAt: now, lastOkAt: now, detail: { seen } })
    .onConflictDoUpdate({ target: syncState.key, set: { lastRunAt: now, lastOkAt: now, detail: { seen } } });
}

/** Post club hits that haven't been posted yet, oldest day first. Returns how many went out. */
export async function announceClubWins(now = new Date()): Promise<number> {
  if (!env.telegramBotToken || !env.telegramWinsChatId) return 0;

  const since = new Date(now.getTime() - (WINDOW_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  const hits = await recentClubHits(CLUBS[CLUBS.length - 1].min, since);
  const [row] = await db.select({ detail: syncState.detail }).from(syncState).where(eq(syncState.key, KEY)).limit(1);
  const before = (row?.detail as { seen?: Seen } | null)?.seen;

  // Days outside the window can't be posted any more, so they don't need remembering.
  const seen: Seen = Object.fromEntries(Object.entries(before ?? {}).filter(([k]) => k.slice(k.lastIndexOf('|') + 1) >= since));
  let posted = 0;
  for (const hit of hits) {
    const club = clubFor(hit.multiplier);
    if (!club) continue;
    const key = `${hit.roobetUid}|${hit.day}`;
    if (club.min <= (seen[key] ?? 0)) continue;
    if (before) {
      await send(clubMessage(hit, club));
      posted++;
    }
    seen[key] = club.min;
    // Saved after every post, so a failure further down the list doesn't repeat this one next run.
    if (before) await save(seen);
  }
  if (!before) await save(seen);
  return posted;
}
