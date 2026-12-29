import type { EventConfig, EventKey, EventStanding } from '@/server/services/monthly-events';
import { SlotThumb } from '@/components/hall-of-fame/SlotArt';
import { formatBet, formatUsd } from '@/lib/format';
import { EVENT_INFO } from '@/lib/monthly-events';

const PLACE = ['1st place', '2nd place', '3rd place'];

/**
 * The top 3 on the main leaderboard's pedestals (2nd · 1st · 3rd), with the
 * slot's picture in place of the player's initial.
 */
function Podium({ top, format }: { top: EventStanding[]; format: (value: number) => string }) {
  return (
    <div className="stage stage--event">
      {[2, 1, 3].map((rank) => {
        const s = top[rank - 1];
        return (
          <div key={rank} className={`stage__place stage__place--${rank}${s ? '' : ' is-open'}`}>
            {rank === 1 && s ? (
              <svg className="stage__crown" width="28" height="22" viewBox="0 0 28 22" aria-hidden="true">
                <path d="M2 6l6 6 6-10 6 10 6-6-2 14H4z" fill="currentColor" />
              </svg>
            ) : null}
            <span className="stage__avatar" aria-hidden="true">
              {s ? <SlotThumb name={s.slot} image={s.image} size={84} /> : '?'}
              <span className="stage__badge">{rank}</span>
            </span>
            <span className="stage__name">{s ? s.displayName : 'Open spot'}</span>
            {s ? (
              <>
                <span className="stage__value num">{format(s.value)}</span>
                <span className="stage__slot">{s.slot}</span>
              </>
            ) : null}
            <span className="stage__block" aria-label={PLACE[rank - 1]}>
              {rank}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** One monthly event: its prize, its rule and its top 3. */
export function EventCard({ event, config, top }: { event: EventKey; config: EventConfig; top: EventStanding[] }) {
  const { title, format } = EVENT_INFO[event];
  return (
    <section className="race event-card" aria-labelledby={`event-${event}`}>
      <div className="race__intro">
        <h2 id={`event-${event}`} className="event-card__title">
          {title}
        </h2>
        {config.prize > 0 ? <p className="race__pool event-card__prize num">{formatUsd(config.prize)}</p> : null}
        <p className="race__lede">
          {event === 'multi' ? 'The highest slot multi of the month wins.' : 'The highest slot payout of the month wins, counted from each player’s highest multi of the day.'}
          {config.minBet > 0 ? ` Minimum bet ${formatBet(config.minBet)}.` : ''}
        </p>
      </div>
      <div className="race__stage">
        <Podium top={top} format={format} />
      </div>
    </section>
  );
}
