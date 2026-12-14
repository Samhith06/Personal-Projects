import type { Metadata } from 'next';
import Link from 'next/link';
import { RaceCountdown } from '@/components/leaderboard/Countdown';
import { DoublePointsBanner } from '@/components/leaderboard/DoublePointsBanner';
import { RaceStats } from '@/components/leaderboard/RaceStats';
import { SiteSwitch } from '@/components/leaderboard/SiteSwitch';
import { StagePodium } from '@/components/leaderboard/StagePodium';
import { LossBackTag, VipTransferTag } from '@/components/VipTransferTag';
import { getCurrentUser } from '@/server/auth/session';
import { boardTotals, currentLeaderboard, getStandings } from '@/server/services/leaderboards';
import { syncStatus } from '@/server/services/sync-status';
import { currentBoost } from '@/server/services/wager-boosts';
import { approvedRoobetUid } from '@/server/services/wagers';
import { env } from '@/lib/env';
import { siteName, toSite } from '@/lib/leaderboard-sites';
import { formatAgo, formatUsd, metricLabel, ordinal } from '@/lib/format';

export const metadata: Metadata = { title: 'Leaderboard' };

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<{ site?: string | string[] }> }) {
  const site = toSite((await searchParams).site);
  const roobet = site === 'roobet';
  const board = await currentLeaderboard(site);
  if (!board) {
    return (
      <div className="container page">
        <SiteSwitch active={site} />
        <span className="kicker">{siteName(site)} leaderboard</span>
        <h1 className="page__title">No {siteName(site)} leaderboard running yet</h1>
        <p className="meta">
          Check back soon — or sign up on {siteName(site)} with code STZY so you&apos;re ready when it starts.
        </p>
      </div>
    );
  }

  const [standings, user, sync, totals, boost] = await Promise.all([
    getStandings(board),
    getCurrentUser(),
    syncStatus(site),
    boardTotals(board),
    // Double points and linked accounts are Roobet only.
    roobet ? currentBoost() : null,
  ]);
  const myUid = roobet && user ? await approvedRoobetUid(user.id) : null;
  const mine = myUid ? standings.find((s) => s.roobetUid === myUid) : null;

  const pool = board.prizes.reduce((a, b) => a + b, 0);
  const label = metricLabel(board.metric);
  const weighted = board.metric === 'weighted';
  const paidPlaces = board.prizes.filter((p) => p > 0).length;
  // While the race runs, paid places nobody holds yet still show their prize.
  const openPrizes = board.status === 'live' && paidPlaces ? board.prizes : undefined;
  const openRows = (openPrizes ?? []).map((prize, i) => ({ rank: i + 1, prize })).filter((p) => p.prize > 0 && p.rank > Math.max(3, standings.length));
  const playUrl = roobet ? env.roobetReferralUrl : env.packdrawReferralUrl;
  const month = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const span = month(board.startsAt) === month(board.endsAt) ? month(board.startsAt) : `${month(board.startsAt)} – ${month(board.endsAt)}`;

  return (
    <div className="container page">
      <SiteSwitch active={site} />
      {boost && board.status === 'live' ? <DoublePointsBanner boost={boost} /> : null}
      <section className="race">
        <div className="race__intro">
          {roobet ? (
            <img src="/brand/roobet-logo-gold.png" alt="Roobet" width={131} height={40} className="race__logo" />
          ) : (
            <span className="race__wordmark">{siteName(site)}</span>
          )}
          <span className="kicker">{roobet ? 'Monthly wager race' : 'Wager race'} · {span}</span>
          <h1 className="race__pool num">{formatUsd(pool)}</h1>
          <p className="race__lede">
            {roobet ? (
              <>
                Play on Roobet with code STZY and every bet counts{weighted ? ' (ranked by Roobet’s weighted wager)' : ''}. Top {paidPlaces} at the end of the month split {formatUsd(pool)}.
              </>
            ) : (
              <>
                Play on Packdraw with code STZY and everything you wager counts. Top {paidPlaces} when the race ends split {formatUsd(pool)}.
              </>
            )}
          </p>
          {board.status === 'live' ? (
            <RaceCountdown startsAt={board.startsAt.toISOString()} endsAt={board.endsAt.toISOString()} serverNow={new Date().toISOString()} />
          ) : (
            <p className="tag tag--neutral" style={{ alignSelf: 'flex-start' }}>
              Final standings
            </p>
          )}
          <div className="row" style={{ gap: 12 }}>
            <a className="btn btn--primary" href={playUrl} target="_blank" rel="noopener sponsored">
              Play on {siteName(site)} →
            </a>
          </div>
          {roobet ? (
            <div className="perk-tags">
              <LossBackTag />
              <VipTransferTag />
            </div>
          ) : null}
        </div>
        <div className="race__stage">{standings.length || openPrizes ? <StagePodium top={standings.slice(0, 3)} label={weighted ? 'Weighted' : 'Wagered'} openPrizes={openPrizes} /> : null}</div>
      </section>

      <RaceStats
        weighted={roobet ? totals.weighted : null}
        wagered={totals.wagered}
        players={totals.players}
        status={board.status !== 'live' ? 'final' : board.startsAt > new Date() ? 'upcoming' : 'live'}
      />

      {mine ? (
        <p className="notice notice--ok">
          You&apos;re <b>{ordinal(mine.rank)}</b> with {formatUsd(mine.wagered)} {label}
          {mine.rank > 1 ? ` · ${formatUsd(standings[mine.rank - 2].wagered - mine.wagered)} behind ${ordinal(mine.rank - 1)}` : ''}.
        </p>
      ) : roobet && user && !myUid ? (
        <p className="notice notice--ok">
          <Link href="/me/link">Link your Roobet username</Link> to see your own rank here.
        </p>
      ) : null}

      {standings.length === 0 ? (
        <p className="notice notice--ok">
          {board.status === 'live' ? 'Nobody is on the board yet. Every place and prize is still open.' : 'No wagers were counted in this race.'}
        </p>
      ) : null}

      {standings.length || openRows.length ? (
        <div className="card" style={{ padding: '8px 12px' }}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 64 }}>Rank</th>
                  <th>Player</th>
                  <th style={{ textAlign: 'right' }}>{weighted ? 'Weighted' : 'Wagered'}</th>
                  <th style={{ textAlign: 'right', width: 110 }}>Prize</th>
                </tr>
              </thead>
              <tbody>
                {standings.slice(3, 50).map((s) => (
                  <tr key={s.rank} className={s.roobetUid === myUid ? 'is-me' : undefined}>
                    <td className="meta num">{s.rank}</td>
                    <td>
                      {s.displayName} {s.boost ? <span className="boost-chip" title="Wagered during double points">{s.boost}×</span> : null}
                    </td>
                    <td className="num" style={{ textAlign: 'right' }}>
                      {formatUsd(s.wagered)}
                    </td>
                    <td className="num" style={{ textAlign: 'right', color: 'var(--color-accent)' }}>
                      {s.prize ? formatUsd(s.prize) : '—'}
                    </td>
                  </tr>
                ))}
                {openRows.map((p) => (
                  <tr key={p.rank}>
                    <td className="meta num">{p.rank}</td>
                    <td className="meta">Open spot</td>
                    <td className="meta num" style={{ textAlign: 'right' }}>
                      —
                    </td>
                    <td className="num" style={{ textAlign: 'right', color: 'var(--color-accent)' }}>
                      {formatUsd(p.prize)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="meta" style={{ padding: '12px 8px 6px' }}>
            {siteName(site)} affiliate data{sync?.lastOkAt ? ` · updated ${formatAgo(sync.lastOkAt)}` : ''}. Names are shown masked for privacy.{standings.some((s) => s.boost) ? ' A 2× tag means that player wagered during double points; those wagers count double above.' : ''}
          </p>
        </div>
      ) : null}

      {weighted ? (
        // Wording required by Roobet for weighted leaderboards.
        <div className="card stack" style={{ gap: 8, fontSize: 14 }}>
          <strong>How wagers are counted</strong>
          <p className="meta">Leaderboard wager amounts may differ from your statistics on Roobet, depending on the games you are playing:</p>
          <ul className="meta" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7 }}>
            <li>Games with RTP of 97% or lower → 100% of wager is counted</li>
            <li>Games with RTP between 97.01% and 98.99% → 50% of wager is counted</li>
            <li>Games with RTP of 99% and over → 10% of wager is counted</li>
          </ul>
          <p className="meta">Any abuse found by STZY or Roobet may result in your prize being forfeit.</p>
        </div>
      ) : null}
    </div>
  );
}
