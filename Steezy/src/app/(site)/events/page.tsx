import type { Metadata } from 'next';
import Link from 'next/link';
import { EventCard } from '@/components/events/EventCard';
import { RaceCountdown } from '@/components/leaderboard/Countdown';
import { getCurrentUser } from '@/server/auth/session';
import { EVENT_KEYS, comingSoon, countedMonth, eventMonth, eventStandings, getEventSettings } from '@/server/services/monthly-events';
import { syncStatus } from '@/server/services/sync-status';
import { approvedRoobetUid } from '@/server/services/wagers';
import { env } from '@/lib/env';
import { formatAgo, ordinal } from '@/lib/format';
import { EVENT_INFO } from '@/lib/monthly-events';

export const metadata: Metadata = { title: 'Monthly Events' };

export default async function EventsPage() {
  const [config, user, sync] = await Promise.all([getEventSettings(), getCurrentUser(), syncStatus('roobet')]);
  const running = EVENT_KEYS.filter((key) => config[key].on);
  if (!running.length) {
    return (
      <div className="container page">
        <span className="kicker">Monthly events</span>
        <h1 className="page__title">No events running right now</h1>
        <p className="meta">Check back soon.</p>
      </div>
    );
  }

  if (comingSoon(config.startsOn)) {
    const start = new Date(`${config.startsOn}T00:00:00.000Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
    return (
      <div className="container page">
        <div className="stack" style={{ gap: 10 }}>
          <span className="kicker">Monthly events</span>
          <h1 className="page__title">Coming soon: starts {start}</h1>
          <p className="meta" style={{ fontSize: 15, maxWidth: '52ch' }}>
            Play slots on Roobet with code STZY from {start} (UTC) and your best hits go on the board by themselves. It starts over every month.
          </p>
        </div>
        <div className="events-grid">
          {running.map((key) => (
            <EventCard key={key} event={key} config={config[key]} top={[]} />
          ))}
        </div>
        <p className="meta">Slots only; Roobet house games don&apos;t count. Roobet shares one hit per player per day (UTC): their highest multi.</p>
      </div>
    );
  }

  const month = countedMonth(eventMonth(), config.startsOn);
  const [boards, myUid] = await Promise.all([
    Promise.all(running.map(async (key) => ({ key, standings: await eventStandings(key, month, config[key].minBet) }))),
    user ? approvedRoobetUid(user.id) : null,
  ]);
  const mine = boards.flatMap(({ key, standings }) => {
    const s = myUid ? standings.find((x) => x.roobetUid === myUid) : null;
    return s ? [{ key, s }] : [];
  });

  return (
    <div className="container page">
      <div className="events-head">
        <div className="stack" style={{ gap: 10 }}>
          <span className="kicker">Monthly events</span>
          <h1 className="page__title">{month.name}</h1>
          <p className="meta" style={{ fontSize: 15, maxWidth: '52ch' }}>
            Play slots on Roobet with code STZY. Your best hits go on the board by themselves, and it starts over every month.
          </p>
          <div>
            <a className="btn btn--primary" href={env.roobetReferralUrl} target="_blank" rel="noopener sponsored">
              Play on Roobet →
            </a>
          </div>
        </div>
        <RaceCountdown label="Month" startsAt={month.startsAt.toISOString()} endsAt={month.endsAt.toISOString()} serverNow={new Date().toISOString()} />
      </div>

      <div className="events-grid">
        {boards.map(({ key, standings }) => (
          <EventCard key={key} event={key} config={config[key]} top={standings.slice(0, 3)} />
        ))}
      </div>

      {mine.length ? (
        <p className="notice notice--ok">
          {mine.map(({ key, s }) => `${EVENT_INFO[key].title}: you’re ${ordinal(s.rank)} with ${EVENT_INFO[key].format(s.value)} on ${s.slot}.`).join(' ')}
        </p>
      ) : user && !myUid ? (
        <p className="notice notice--ok">
          <Link href="/me/link">Link your Roobet username</Link> to see your own rank here.
        </p>
      ) : null}

      <p className="meta">
        Slots only; Roobet house games don&apos;t count. Roobet shares one hit per player per day (UTC): their highest multi. Other wins
        that day can&apos;t be counted.{sync?.lastOkAt ? ` Updated ${formatAgo(sync.lastOkAt)}.` : ''} Names are shown masked for privacy.
      </p>
    </div>
  );
}
