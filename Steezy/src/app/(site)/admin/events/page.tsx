import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/admin/Flash';
import { formatBet } from '@/lib/format';
import { EVENT_INFO } from '@/lib/monthly-events';
import { saveMonthlyEvents } from '@/server/actions/events';
import { getCurrentUser, hasRole } from '@/server/auth/session';
import { roobetNames } from '@/server/services/leaderboards';
import { EVENT_KEYS, comingSoon, countedMonth, eventMonth, eventStandings, getEventSettings } from '@/server/services/monthly-events';

export const metadata: Metadata = { title: 'Monthly events' };

/** This month and the five before it. */
const MONTHS = [0, -1, -2, -3, -4, -5];

export default async function MonthlyEventsAdmin({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; month?: string }> }) {
  // Real Roobet names, so don't lean on the layout's check alone.
  const user = await getCurrentUser();
  if (!hasRole(user, 'mod')) notFound();
  const canEdit = hasRole(user, 'admin');

  const params = await searchParams;
  const months = MONTHS.map((offset) => eventMonth(offset));
  const config = await getEventSettings();
  const month = countedMonth(months.find((m) => m.key === params.month) ?? months[0], config.startsOn);
  const boards = await Promise.all(EVENT_KEYS.map(async (key) => ({ key, rows: (await eventStandings(key, month, config[key].minBet)).slice(0, 10) })));
  const names = await roobetNames(boards.flatMap((b) => b.rows.map((r) => r.roobetUid)));

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h1 className="admin__title">Monthly events</h1>
        <p className="admin__sub">
          Both events start over by themselves on the 1st of each month (UTC). Turn both off to take Monthly Events out of the site menu.
        </p>
      </div>
      <Flash ok={params.ok} error={params.error} />

      <form action={saveMonthlyEvents} className="card stack" style={{ gap: 18 }}>
        <fieldset disabled={!canEdit} className="stack" style={{ gap: 18, border: 0, padding: 0, margin: 0 }}>
          {EVENT_KEYS.map((key) => (
            <div key={key} className="stack" style={{ gap: 12 }}>
              <label className="check">
                <input type="checkbox" name={`${key}On`} defaultChecked={config[key].on} />
                <strong>{EVENT_INFO[key].title}</strong> is on
              </label>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor={`ev-${key}-prize`}>Prize for 1st ($, 0 hides it)</label>
                  <input id={`ev-${key}-prize`} name={`${key}Prize`} type="number" min="0" step="1" className="input" defaultValue={config[key].prize} />
                </div>
                <div className="field">
                  <label htmlFor={`ev-${key}-min`}>Minimum bet ($, 0 for none)</label>
                  <input id={`ev-${key}-min`} name={`${key}MinBet`} type="number" min="0" step="0.01" className="input" defaultValue={config[key].minBet} />
                </div>
              </div>
            </div>
          ))}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="ev-start">First day that counts (UTC)</label>
              <input id="ev-start" name="startsOn" type="date" className="input" defaultValue={config.startsOn} required />
            </div>
          </div>
          <p className="meta">
            {comingSoon(config.startsOn) ? 'Until that day the page says “Coming soon”. ' : ''}An event you turn on mid-month counts the whole month so far. A new minimum bet applies to every month listed below, so pay last
            month&apos;s winners before changing it.
          </p>
          <div>
            <button className="btn btn--primary" type="submit">
              Save changes
            </button>
          </div>
        </fieldset>
      </form>

      <nav className="row" style={{ gap: 8 }} aria-label="Month">
        {months.map((m) => (
          <Link key={m.key} href={`/admin/events?month=${m.key}`} className={`btn ${m.key === month.key ? 'btn--primary' : 'btn--secondary'}`} aria-current={m.key === month.key ? 'page' : undefined}>
            {m.name}
          </Link>
        ))}
      </nav>
      <p className="meta">
        {month.key === months[0].key ? 'Standings so far.' : 'Final top 10, listed whether or not the event was on that month.'} These prizes
        aren&apos;t in Payouts; pay 1st place directly. Roobet only sends each player&apos;s highest multi of the day, so if someone claims a
        bigger win, ask them for the bet link.
      </p>

      {boards.map(({ key, rows }) => (
        <section key={key} className="card">
          <strong>
            {EVENT_INFO[key].title} · {month.name}
          </strong>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Roobet name</th>
                  <th>Shown as</th>
                  <th>Slot</th>
                  <th>Day (UTC)</th>
                  <th style={{ textAlign: 'right' }}>Bet</th>
                  <th style={{ textAlign: 'right' }}>{EVENT_INFO[key].column}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.roobetUid}>
                    <td className="meta num">{r.rank}</td>
                    <td style={{ fontWeight: 500 }}>{names.get(r.roobetUid) ?? '—'}</td>
                    <td className="meta">{r.displayName}</td>
                    <td>{r.slot}</td>
                    <td className="meta num">{r.day}</td>
                    <td className="num" style={{ textAlign: 'right' }}>
                      {formatBet(r.bet)}
                    </td>
                    <td className="num" style={{ textAlign: 'right' }}>
                      {EVENT_INFO[key].format(r.value)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 ? <p className="meta" style={{ padding: 8 }}>Nothing counted in this month yet.</p> : null}
          </div>
        </section>
      ))}
    </div>
  );
}
