import { saveGiveaway, saveRaffle } from '@/server/actions/draws';
import type { Giveaway, Eligibility } from '@/server/services/giveaways';
import type { Raffle } from '@/server/services/raffles';
import { formatPrizes } from '@/lib/prizes';

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Starting values for a new raffle (e.g. the Christmas one), so staff only check and press Create. */
export type RafflePreset = { name: string; start: Date; end: Date; prizes: string[]; slug: string; referralTickets: boolean };

export function RaffleForm({ raffle, preset }: { raffle?: Raffle; preset?: RafflePreset }) {
  const now = new Date();
  const start = raffle?.startsAt ?? preset?.start ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = raffle?.endsAt ?? preset?.end ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  const name = raffle?.name ?? preset?.name ?? `${start.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })} wager raffle`;
  return (
    <form action={saveRaffle} className="stack" style={{ gap: 14 }}>
      {raffle ? <input type="hidden" name="id" value={raffle.id} /> : null}
      <fieldset disabled={Boolean(raffle && raffle.status !== 'draft')} className="stack" style={{ gap: 14, border: 0, padding: 0, margin: 0 }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="r-name">Name</label>
            <input id="r-name" name="name" className="input" defaultValue={name} required />
          </div>
          <div className="field">
            <label htmlFor="r-start">Start (UTC day)</label>
            <input id="r-start" name="startDay" type="date" className="input" defaultValue={day(start)} required />
          </div>
          <div className="field">
            <label htmlFor="r-end">End (UTC day, inclusive)</label>
            <input id="r-end" name="endDay" type="date" className="input" defaultValue={day(end)} required />
          </div>
          <div className="field">
            <label htmlFor="r-per">Weighted wager per ticket ($)</label>
            <input id="r-per" name="usdPerTicket" type="number" min="1" step="1" className="input" defaultValue={raffle?.usdPerTicket ?? 1000} required />
          </div>
          <div className="field">
            <label htmlFor="r-max">Max wager tickets per member (0 = no limit)</label>
            <input id="r-max" name="maxTicketsPerUser" type="number" min="0" step="1" className="input" defaultValue={raffle?.maxTicketsPerUser ?? 0} required />
          </div>
          <div className="field">
            <label htmlFor="r-slug">Own page (optional), e.g. christmas</label>
            <input id="r-slug" name="slug" className="input" placeholder="christmas" defaultValue={raffle?.slug ?? preset?.slug ?? ''} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="r-prizes">Prizes, 1st first, one per line. A number is cash; anything else is an item. “4 x GTA 6” fills four places.</label>
          <textarea
            id="r-prizes"
            name="prizes"
            className="input"
            rows={5}
            defaultValue={raffle ? formatPrizes(raffle.prizes, raffle.prizeLabels) : (preset?.prizes ?? ['500', '250', '100', '50', '50']).join('\n')}
            required
          />
        </div>
        <label className="check">
          <input type="checkbox" name="referralTickets" defaultChecked={raffle?.referralTickets ?? preset?.referralTickets ?? false} />
          Referrals: members get a referral link and see what each friend is worth. Staff add the referral tickets by hand when a member claims them
        </label>
        <p className="meta" style={{ margin: 0 }}>
          Everything counts weighted wager. Referral, stream giveaway and staff tickets come on top of the cap. Wager tickets need the member&apos;s
          Roobet username approved.
        </p>
        <div>
          <button className="btn btn--primary" type="submit">
            {raffle ? 'Save changes' : 'Create raffle'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

const TIMER_MINUTES = [1, 2, 3, 5, 7, 10, 15, 20, 30, 45, 60];
const WAIT_MINUTES = [5, 10, 15, 20, 30, 45, 60, 90, 120];

export function GiveawayForm({ giveaway, raffles = [] }: { giveaway?: Giveaway; raffles?: { id: string; name: string; status: string }[] }) {
  const e = (giveaway?.eligibility ?? { kickLinked: true, minDiscordAgeDays: 7 }) as Eligibility;
  return (
    <form action={saveGiveaway} className="stack" style={{ gap: 14 }}>
      {giveaway ? <input type="hidden" name="id" value={giveaway.id} /> : null}
      <fieldset disabled={Boolean(giveaway && giveaway.status !== 'draft')} className="stack" style={{ gap: 14, border: 0, padding: 0, margin: 0 }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="g-title">Internal title</label>
            <input id="g-title" name="title" className="input" defaultValue={giveaway?.title ?? 'Stream giveaway'} required />
          </div>
          <div className="field">
            <label htmlFor="g-raffle">Prize is raffle tickets in</label>
            <select id="g-raffle" name="raffleId" className="input" defaultValue={giveaway?.raffleId ?? ''}>
              <option value="">No raffle (normal prize)</option>
              {raffles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.status})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="g-tickets">Tickets per winner</label>
            <input id="g-tickets" name="raffleTicketCount" type="number" min="1" max="100" className="input" defaultValue={giveaway?.raffleTicketCount ?? 1} />
          </div>
          <div className="field">
            <label htmlFor="g-prize">Prize (shown publicly; blank = “1 … ticket” for raffle prizes)</label>
            <input id="g-prize" name="prize" className="input" defaultValue={giveaway ? giveaway.prize : '$10 Roobet tip'} />
          </div>
          <div className="field">
            <label htmlFor="g-kw">Chat keyword (blank = site only)</label>
            <input id="g-kw" name="entryKeyword" className="input" defaultValue={giveaway ? (giveaway.entryKeyword ?? '') : '!join'} />
          </div>
          <div className="field">
            <label htmlFor="g-win">Winners</label>
            <input id="g-win" name="winnersCount" type="number" min="1" max="50" className="input" defaultValue={giveaway?.winnersCount ?? 1} />
          </div>
          <div className="field">
            <label htmlFor="g-wait">Countdown before people can join</label>
            <select id="g-wait" name="waitMinutes" className="input" defaultValue={giveaway ? String(giveaway.waitMinutes ?? '') : '30'}>
              <option value="">None: entries open straight away</option>
              {WAIT_MINUTES.map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="g-timer">Join window, then it draws</label>
            <select id="g-timer" name="timerMinutes" className="input" defaultValue={giveaway ? String(giveaway.timerMinutes ?? '') : '5'}>
              <option value="">No timer, draw by hand</option>
              {TIMER_MINUTES.map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="g-rounds">How many times it runs</label>
            <input id="g-rounds" name="rounds" type="number" min="1" max="48" className="input" defaultValue={giveaway?.rounds ?? 1} />
          </div>
          <div className="field">
            <label htmlFor="g-age">Min Discord account age (days)</label>
            <input id="g-age" name="minDiscordAgeDays" type="number" min="0" className="input" defaultValue={e.minDiscordAgeDays ?? 0} />
          </div>
          <div className="field">
            <label htmlFor="g-watch">Min watch time (hours)</label>
            <input id="g-watch" name="minWatchHours" type="number" min="0" step="0.5" className="input" defaultValue={e.minWatchMinutes ? e.minWatchMinutes / 60 : 0} />
          </div>
        </div>
        <label className="check">
          <input type="checkbox" name="kickLinked" defaultChecked={e.kickLinked ?? false} />
          Needs a linked Kick account (required for chat entry)
        </label>
        <label className="check">
          <input type="checkbox" name="roobetApproved" defaultChecked={e.roobetApproved ?? false} />
          Needs an approved Roobet username
        </label>
        <p className="meta" style={{ margin: 0 }}>
          Each round: the countdown (people can&apos;t join yet), then the join window, then the draw. With more than 1 run the next round&apos;s countdown starts as soon as a winner is drawn, e.g. 30 minutes + 5 minutes × 3 runs. You can stop the remaining rounds from the giveaway&apos;s page.
        </p>
        <div>
          <button className="btn btn--primary" type="submit">
            {giveaway ? 'Save changes' : 'Create giveaway'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
