import type { Metadata } from 'next';
import Link from 'next/link';
import { getCurrentUser } from '@/server/auth/session';
import { getRaffleBySlug } from '@/server/services/raffles';
import { loadRaffleView, RaffleDetails, RaffleHero } from '@/components/raffle/RaffleView';
import { ChristmasBackground } from '@/components/raffle/ChristmasBackground';

export const metadata: Metadata = {
  title: 'Christmas giveaway',
  description: 'Win a PlayStation 5 or a copy of GTA 6. Earn raffle tickets by watching the streams, wagering under code STZY and referring friends.',
};
export const dynamic = 'force-dynamic';

/** The Christmas raffle: the raffle whose page address (slug) is `christmas`. */
export default async function ChristmasPage({ searchParams }: { searchParams: Promise<{ referral?: string; referralError?: string }> }) {
  const [raffle, user, notice] = await Promise.all([getRaffleBySlug('christmas'), getCurrentUser(), searchParams]);

  if (!raffle || raffle.status === 'draft') {
    return (
      <div className="xmas-stage">
        <ChristmasBackground />
        <div className="xmas-hero__scrim" aria-hidden="true" />
        <section className="container xmas-stage__content stack" style={{ gap: 16 }}>
          <span className="kicker">Christmas giveaway</span>
          <h1 className="xmas-title">Something&apos;s under the tree.</h1>
          <p className="hero__lede">The Christmas raffle opens soon. Follow the stream so you don&apos;t miss it.</p>
          <div>
            <Link className="btn btn--secondary" href="/raffles">
              See raffles
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const data = await loadRaffleView(raffle, user?.id ?? null);
  return (
    <>
      <div className="xmas-stage">
        <ChristmasBackground />
        <div className="xmas-hero__scrim" aria-hidden="true" />
        <div className="container xmas-stage__content">
          <RaffleHero
            data={data}
            festive
            bare
            title={
              <>
                <span className="kicker">Christmas giveaway</span>
                <h1 className="xmas-title">{raffle.name}</h1>
                <p className="hero__lede" style={{ marginTop: 10 }}>
                  Earn tickets by watching the streams, wagering under code STZY and bringing your friends. One random draw, live on stream.
                </p>
              </>
            }
          />
        </div>
      </div>
      <div className="container page" style={{ paddingTop: 24 }}>
        <RaffleDetails data={data} path="/christmas" notice={notice} />
      </div>
    </>
  );
}
