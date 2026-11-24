import Link from 'next/link';
import type { Raffle, TicketRow } from '@/server/services/raffles';
import { getRaffleWinners, getTickets, myRaffleStatus, rafflePrizeNames } from '@/server/services/raffles';
import { ensureReferralCode, referralSummary } from '@/server/services/referrals';
import { addReferralCode } from '@/server/actions/account';
import { siteUrl } from '@/lib/env';
import { formatAgo, formatCountdown, formatUsd, maskName, metricLabel, ordinal, prizeName } from '@/lib/format';
import { LoginButton } from '@/components/LoginButton';
import { CopyLink } from '@/components/admin/CopyLink';
import { ChristmasBackground } from './ChristmasBackground';

/** Everything a raffle page shows, loaded once. */
export async function loadRaffleView(raffle: Raffle, userId: string | null) {
  const tickets = await getTickets(raffle);
  const [mine, winners, referral] = await Promise.all([
    userId ? myRaffleStatus(raffle, userId, tickets) : Promise.resolve(null),
    raffle.status === 'drawn' ? getRaffleWinners(raffle.id) : Promise.resolve([]),
    userId && raffle.referralTickets
      ? (async () => {
          const code = await ensureReferralCode(userId);
          const summary = await referralSummary(userId);
          return summary ? { ...summary, code } : null;
        })()
      : Promise.resolve(null),
  ]);
  const total = tickets.reduce((s, t) => s + t.tickets, 0);
  return { raffle, tickets, total, mine, winners, referral, userId };
}

export type RaffleViewData = Awaited<ReturnType<typeof loadRaffleView>>;

/**
 * Rough chance of winning any prize. With no more players than prizes everyone
 * wins; otherwise 1 − (1 − share)^picks, which is close for a big pool.
 */
function winChance(mine: number, total: number, prizes: number, players: number) {
  if (!mine || !total) return 0;
  if (players <= prizes) return 1;
  return 1 - Math.pow(1 - mine / total, prizes);
}

/** Consecutive places with the same prize fold together: "2nd–5th · GTA 6 ×4". */
function prizeGroups(raffle: Raffle) {
  const list = rafflePrizeNames(raffle).map((p) => prizeName(p.amount, p.label));
  const groups: { from: number; to: number; name: string }[] = [];
  list.forEach((name, i) => {
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.to = i + 1;
    else groups.push({ from: i + 1, to: i + 1, name });
  });
  return groups;
}

const placeLabel = (g: { from: number; to: number }) => (g.from === g.to ? `${ordinal(g.from)} prize` : `${ordinal(g.from)}–${ordinal(g.to)} prizes`);

const closeTime = (d: Date) => d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const shortDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Status, prizes and the headline numbers. `festive` puts the Christmas scene behind it. */
export function RaffleHero({ data, festive, bare, title }: { data: RaffleViewData; festive?: boolean; bare?: boolean; title?: React.ReactNode }) {
  const { raffle, tickets, total } = data;
  const upcoming = raffle.status === 'open' && raffle.startsAt > new Date();
  const groups = prizeGroups(raffle);
  const status =
    raffle.status === 'drawn' ? (
      <span className="tag tag--neutral">Drawn {raffle.drawnAt ? shortDay(raffle.drawnAt) : ''}</span>
    ) : raffle.status === 'closed' ? (
      <span className="tag tag--warn">Tickets frozen · draw live on stream soon</span>
    ) : upcoming ? (
      <span className="tag tag--neutral">Tickets start counting {shortDay(raffle.startsAt)}</span>
    ) : (
      <span className="tag tag--accent">
        <span className="dot dot--live" aria-hidden="true" />
        Open · tickets counting
      </span>
    );

  const body = (
    <div className={festive ? 'xmas-hero__inner stack' : 'stack'} style={{ gap: 22 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        {status}
        {raffle.status === 'open' ? <span style={{ fontSize: 13, color: 'var(--color-accent-300)' }}>Closes {closeTime(raffle.endsAt)} UTC</span> : null}
      </div>
      <div>{title ?? <h2 style={{ fontSize: 34 }}>{raffle.name}</h2>}</div>
      <div className={festive ? 'xmas-prizes' : 'prize-grid'}>
        {groups.map((g) => (
          <div key={g.from} className={festive ? `xmas-prize${g.from === 1 ? ' xmas-prize--top' : ''}` : 'prize'}>
            <span>{placeLabel(g)}</span>
            <b className={festive ? undefined : 'num'}>
              {g.name}
              {g.to > g.from ? <em> ×{g.to - g.from + 1}</em> : null}
            </b>
          </div>
        ))}
      </div>
      <div className="row" style={{ gap: 28 }}>
        {raffle.status === 'open' ? (
          <div>
            <div className="hero-label">{upcoming ? 'Starts in' : 'Ends in'}</div>
            <div className="num hero-value">{formatCountdown(upcoming ? raffle.startsAt : raffle.endsAt) ?? 'Closing'}</div>
          </div>
        ) : null}
        <div>
          <div className="hero-label">Tickets in the draw</div>
          <div className="num hero-value">{total.toLocaleString('en-US')}</div>
        </div>
        <div>
          <div className="hero-label">Players</div>
          <div className="num hero-value">{tickets.length.toLocaleString('en-US')}</div>
        </div>
      </div>
    </div>
  );

  if (!festive) return <div className="card raffle-hero">{body}</div>;
  // The page draws the Christmas scene full width behind this itself.
  if (bare) return body;
  return (
    <div className="xmas-hero">
      <ChristmasBackground />
      <div className="xmas-hero__scrim" aria-hidden="true" />
      {body}
    </div>
  );
}

/** "Your tickets", ways to earn, referrals, leaderboard, winners and the fairness note. */
export function RaffleDetails({ data, path, notice }: { data: RaffleViewData; path: string; notice?: { referral?: string; referralError?: string } }) {
  const { raffle, tickets, total, mine, winners, referral, userId } = data;
  const per = formatUsd(raffle.usdPerTicket);
  const prizes = raffle.prizes.length;
  const chance = mine && mine.tickets ? winChance(mine.tickets, total, prizes, tickets.length) : null;
  const open = raffle.status === 'open' || raffle.status === 'draft';

  return (
    <>
      {winners.length ? <Winners winners={winners} raffleId={raffle.id} /> : null}

      <section className="raffle-split">
        <div className="card stack" style={{ gap: 18 }}>
          <span className="kicker">Your tickets</span>
          {!userId ? (
            <>
              <p>Log in to see your tickets and where they came from.</p>
              <div>
                <LoginButton label="Log in to see your tickets" returnTo={path} />
              </div>
            </>
          ) : mine ? (
            <YourTickets raffle={raffle} mine={mine} chance={chance} players={tickets.length} />
          ) : null}
        </div>

        <div className="card stack" style={{ gap: 14 }}>
          <span className="kicker">How to earn tickets</span>
          <Way n="1" title="Watch the Kick streams">
            Stream giveaways run during the stream. Type <code>!join</code> in chat when one pops up. Every winner gets a ticket. You need your Kick account linked.
          </Way>
          <Way n="2" title={`Wager under code STZY`}>
            Every {per} {raffle.metric === 'weighted' ? 'weighted wager' : 'wagered'} on Roobet is 1 ticket ({formatUsd(raffle.usdPerTicket * 5)} = 5 tickets). It&apos;s
            counted automatically once your Roobet username is approved.
            {raffle.metric === 'weighted' ? ' Weighted wager is Roobet’s own figure: low-edge games count for less.' : ''}
          </Way>
          {raffle.referralTickets ? (
            <Way n="3" title="Refer your friends">
              Share your referral link. Every {per} weighted wager a friend you referred puts in earns <b>you</b> a ticket too, on top of their own —
              for every friend you refer. To claim them, message a mod on Telegram or open a support ticket on Discord. We check the referral and add
              your tickets.
            </Way>
          ) : null}
          {raffle.maxTicketsPerUser > 0 ? (
            <p className="meta" style={{ margin: 0 }}>
              Up to {raffle.maxTicketsPerUser} tickets per person from wagering.
            </p>
          ) : null}
          <p className="meta" style={{ margin: 0 }}>
            The draw is random: more tickets means a better chance, not a guaranteed prize. Each person can win once, so there are {prizes} different winners.
          </p>
        </div>
      </section>

      {raffle.referralTickets && userId && referral ? <ReferralCard referral={referral} mine={mine} path={path} notice={notice} open={open} /> : null}

      <Leaderboard tickets={tickets} total={total} userId={userId} prizes={prizes} />

      {raffle.seedHash ? (
        <section className="card row" style={{ gap: 24, alignItems: 'flex-start' }}>
          <div className="stack" style={{ flex: '1 1 380px', gap: 8 }}>
            <strong>Provably fair draw</strong>
            <p className="meta">
              Before tickets close we publish a fingerprint of a secret seed. After the draw we reveal the seed, so anyone can re-run the draw and check the
              winners. <Link href={raffle.status === 'drawn' ? `/fair?raffle=${raffle.id}` : '/fair'}>How it works</Link>
            </p>
          </div>
          <div className="stack" style={{ flex: '1 1 360px', gap: 6 }}>
            <span className="meta">Seed fingerprint (SHA-256)</span>
            <code className="hash">{raffle.seedHash}</code>
          </div>
        </section>
      ) : null}
    </>
  );
}

function Way({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <div className="way">
      <span className="way__n" aria-hidden="true">
        {n}
      </span>
      <div>
        <strong>{title}</strong>
        <p className="meta" style={{ margin: '4px 0 0' }}>
          {children}
        </p>
      </div>
    </div>
  );
}

type Mine = NonNullable<RaffleViewData['mine']>;

function YourTickets({ raffle, mine, chance, players }: { raffle: Raffle; mine: Mine; chance: number | null; players: number }) {
  const rows = [
    { label: 'Stream giveaways', value: mine.streamTickets, show: true },
    { label: 'Wagering', value: mine.wagerTickets, show: true },
    { label: 'Referrals', value: mine.referralTickets, show: raffle.referralTickets },
    { label: 'Adjustments', value: mine.manualTickets, show: mine.manualTickets !== 0 },
  ].filter((r) => r.show);
  return (
    <>
      <div className="row" style={{ alignItems: 'baseline', gap: 12 }}>
        <span className="num" style={{ fontSize: 64, fontWeight: 600, letterSpacing: '-0.04em', lineHeight: 1 }}>
          {mine.tickets}
        </span>
        <span className="meta">
          ticket{mine.tickets === 1 ? '' : 's'}
          {mine.rank ? ` · #${mine.rank} of ${players}` : ''}
        </span>
      </div>
      <div className="ticket-sources">
        {rows.map((r) => (
          <div key={r.label} className="ticket-source">
            <span>{r.label}</span>
            <b className="num">
              {r.value > 0 && r.label === 'Adjustments' ? '+' : ''}
              {r.value}
            </b>
          </div>
        ))}
      </div>
      {!mine.linked ? (
        <p className="meta" style={{ margin: 0 }}>
          Your wagers aren&apos;t counting yet. <Link href="/me/link">Link your Roobet username</Link> to earn wager tickets.
        </p>
      ) : mine.capped ? (
        <p className="meta" style={{ margin: 0 }}>
          You&apos;ve hit the cap for wager tickets.
        </p>
      ) : raffle.status === 'open' ? (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row" style={{ justifyContent: 'space-between', fontSize: 14 }}>
            <span className="meta">Next wager ticket</span>
            <span className="num">
              {formatUsd(mine.towardNext)} / {formatUsd(raffle.usdPerTicket)}
            </span>
          </div>
          <div className="bar">
            <div className="bar__fill" style={{ width: `${(mine.towardNext / raffle.usdPerTicket) * 100}%` }} />
          </div>
        </div>
      ) : null}
      <div className="row" style={{ gap: 12 }}>
        <div className="mini">
          <span className="meta">Chance of a prize</span>
          <b className="num">{chance === null ? '—' : `≈ ${(chance * 100).toFixed(1)}%`}</b>
        </div>
        <div className="mini">
          <span className="meta">{raffle.metric === 'weighted' ? 'Weighted wager' : 'Wagered'} so far</span>
          <b className="num">{formatUsd(mine.wagered)}</b>
        </div>
      </div>
      {mine.grants.length ? (
        <div className="stack" style={{ gap: 6 }}>
          <span className="meta">Recent tickets</span>
          {mine.grants.slice(0, 6).map((g, i) => (
            <div key={i} className="row" style={{ justifyContent: 'space-between', fontSize: 14 }}>
              <span>
                {g.source === 'stream' ? (
                  (g.reason ?? 'Stream giveaway')
                ) : g.source === 'referral' ? (
                  <>
                    Referral{g.reason ? <span className="meta"> · {g.reason}</span> : null}
                  </>
                ) : (
                  <>
                    Adjustment{g.reason ? <span className="meta"> · {g.reason}</span> : null}
                  </>
                )}
              </span>
              <span className="num">
                {g.tickets > 0 ? '+' : '−'}
                {Math.abs(g.tickets)} <span className="meta">{formatAgo(g.at)}</span>
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <p className="meta" style={{ margin: 0 }}>
        Wager tickets update from Roobet every 10 minutes ({metricLabel(raffle.metric)}).
      </p>
    </>
  );
}

function ReferralCard({
  referral,
  mine,
  path,
  notice,
  open,
}: {
  referral: NonNullable<RaffleViewData['referral']>;
  mine: RaffleViewData['mine'];
  path: string;
  notice?: { referral?: string; referralError?: string };
  open: boolean;
}) {
  const friends = mine?.referrals ?? [];
  return (
    <section id="referrals" className="card stack" style={{ gap: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>Your referrals</strong>
        <span className="meta">
          {friends.length} referred · {mine?.referralTickets ?? 0} ticket{mine?.referralTickets === 1 ? '' : 's'} added
        </span>
      </div>
      <p className="meta" style={{ margin: 0 }}>
        Referral tickets are added by the team. Message a mod on Telegram or open a support ticket on Discord to claim what your friends are worth
        below.
      </p>
      {notice?.referral === 'added' ? <p className="notice notice--ok">Saved: your referrer can claim tickets when you wager.</p> : null}
      {notice?.referralError ? <p className="notice notice--danger">{notice.referralError}</p> : null}
      {referral.code && open ? (
        <div className="stack" style={{ gap: 6 }}>
          <span className="meta">Your referral link. Friends who sign up with it count as yours.</span>
          <CopyLink value={siteUrl(`/r/${referral.code}`)} />
          <span className="meta">
            Or they can type your code <b>{referral.code}</b> on this page in their first 14 days. They also need to play under code STZY and link their Roobet
            username.
          </span>
        </div>
      ) : null}
      {friends.length ? (
        <div className="stack" style={{ gap: 6 }}>
          {friends.map((f, i) => (
            <div key={i} className="row" style={{ justifyContent: 'space-between', fontSize: 14 }}>
              <span>
                {f.name}
                {!f.linked ? <span className="meta"> · hasn&apos;t linked Roobet yet</span> : null}
              </span>
              <span className="num">
                worth {f.tickets} ticket{f.tickets === 1 ? '' : 's'}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {referral.referrerName ? (
        <p className="meta" style={{ margin: 0 }}>
          You were referred by <b>{referral.referrerName}</b>.
        </p>
      ) : referral.canAddReferrer ? (
        <form action={addReferralCode} className="row" style={{ gap: 10, alignItems: 'flex-end' }}>
          <input type="hidden" name="back" value={`${path}#referrals`} />
          <div className="field" style={{ flex: '1 1 220px' }}>
            <label htmlFor="ref-code">Did someone refer you? Their code</label>
            <input id="ref-code" name="code" className="input" required autoComplete="off" maxLength={24} />
          </div>
          <button className="btn btn--secondary" type="submit">
            Add referrer
          </button>
        </form>
      ) : null}
    </section>
  );
}

function Leaderboard({ tickets, total, userId, prizes }: { tickets: TicketRow[]; total: number; userId: string | null; prizes: number }) {
  const top = tickets.slice(0, 20);
  return (
    <section className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>Most tickets</strong>
        <span className="meta">{total.toLocaleString('en-US')} tickets in the pool</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: 48 }}>#</th>
              <th>Player</th>
              <th style={{ textAlign: 'right' }}>Tickets</th>
              <th style={{ textAlign: 'right' }}>Chance</th>
            </tr>
          </thead>
          <tbody>
            {top.map((t, i) => {
              const you = t.userId === userId;
              const chance = winChance(t.tickets, total, prizes, tickets.length);
              return (
                <tr key={t.userId} className={you ? 'is-you' : undefined}>
                  <td className="num meta">{i + 1}</td>
                  <td>{you ? <b>You</b> : maskName(t.name)}</td>
                  <td className="num" style={{ textAlign: 'right' }}>
                    {t.tickets.toLocaleString('en-US')}
                  </td>
                  <td className="num meta" style={{ textAlign: 'right' }}>
                    ≈ {(chance * 100).toFixed(1)}%
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {top.length === 0 ? (
          <p className="meta" style={{ padding: 8 }}>
            No tickets yet. Be the first.
          </p>
        ) : null}
      </div>
    </section>
  );
}

function Winners({ winners, raffleId }: { winners: Awaited<ReturnType<typeof getRaffleWinners>>; raffleId: string }) {
  return (
    <section className="card stack" style={{ gap: 12 }}>
      <strong>Winners</strong>
      {winners.map((w) => (
        <div key={w.position} className="row" style={{ justifyContent: 'space-between' }}>
          <span>
            <span className="meta" style={{ display: 'inline-block', width: 40 }}>
              {ordinal(w.position)}
            </span>
            {w.name}
          </span>
          <span className="num" style={{ color: 'var(--color-accent)' }}>
            {prizeName(w.prize, w.prizeLabel)}
          </span>
        </div>
      ))}
      <Link href={`/fair?raffle=${raffleId}`} style={{ fontSize: 13 }}>
        Verify draw · seed revealed
      </Link>
    </section>
  );
}
