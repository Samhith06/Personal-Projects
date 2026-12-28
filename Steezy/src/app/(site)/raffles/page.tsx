import type { Metadata } from 'next';
import Link from 'next/link';
import { getCurrentUser } from '@/server/auth/session';
import { getRaffleWinners, openRaffles, pastRaffles } from '@/server/services/raffles';
import { formatUsd, ordinal, prizeName } from '@/lib/format';
import { loadRaffleView, RaffleDetails, RaffleHero } from '@/components/raffle/RaffleView';

export const metadata: Metadata = { title: 'Raffles' };

export default async function RafflesPage({ searchParams }: { searchParams: Promise<{ referral?: string; referralError?: string }> }) {
  const [allOpen, user, allPast, notice] = await Promise.all([openRaffles(), getCurrentUser(), pastRaffles(), searchParams]);
  // The Christmas raffle is off the public site; staff still see it in Admin > Raffles.
  const open = allOpen.filter((r) => r.slug !== 'christmas');
  const past = allPast.filter((r) => r.slug !== 'christmas');
  const pastWinners = await Promise.all(past.map((r) => getRaffleWinners(r.id)));
  const views = await Promise.all(open.map((r) => loadRaffleView(r, user?.id ?? null)));
  const perTicket = open.length && open.every((r) => r.usdPerTicket === open[0].usdPerTicket) ? formatUsd(open[0].usdPerTicket) : '$1,000';

  return (
    <div className="container page">
      <div className="stack" style={{ gap: 10 }}>
        <span className="kicker">Raffles</span>
        <h1 className="page__title">Every {perTicket} wagered is a ticket.</h1>
        <p className="meta" style={{ fontSize: 15, maxWidth: '58ch' }}>
          Tickets come automatically from your Roobet wagers under code STZY, plus stream giveaways and referrals when a raffle has them. No entering, no
          buying. The draw happens live on stream.
        </p>
      </div>

      {views.length ? (
        views.map((v) => (
          <section key={v.raffle.id} className="stack" style={{ gap: 24 }}>
            <RaffleHero data={v} />
            <RaffleDetails data={v} path="/raffles" notice={notice} />
          </section>
        ))
      ) : (
        <div className="card">
          <p className="meta">No raffle running right now.</p>
        </div>
      )}

      {past.length ? (
        <section className="stack">
          <h2 style={{ fontSize: 24 }}>Past raffles</h2>
          <div className="card-grid">
            {past.map((r, i) => (
              <article key={r.id} className="card stack" style={{ gap: 12 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>{r.name}</strong>
                  <span className="tag tag--neutral">{r.status === 'drawn' ? 'Drawn' : 'Draw on stream soon'}</span>
                </div>
                {pastWinners[i].map((w) => (
                  <div key={w.position} className="row" style={{ justifyContent: 'space-between', fontSize: 14 }}>
                    <span>
                      <span className="meta" style={{ display: 'inline-block', width: 34 }}>
                        {ordinal(w.position)}
                      </span>
                      {w.name}
                    </span>
                    <span className="num" style={{ color: 'var(--color-accent)' }}>
                      {prizeName(w.prize, w.prizeLabel)}
                    </span>
                  </div>
                ))}
                {r.status === 'drawn' ? (
                  <Link href={`/fair?raffle=${r.id}`} style={{ fontSize: 13 }}>
                    Verify draw · seed revealed
                  </Link>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
