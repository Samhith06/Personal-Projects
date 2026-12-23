import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { dayCount, parseDay, rangePresets, type DayRange } from '@/lib/date-range';
import { dateShort, formatUsd } from '@/lib/format';
import { displayName } from '@/lib/identity';
import { getCurrentUser, hasRole } from '@/server/auth/session';
import { profilePath } from '@/server/services/profiles';
import { wagerReport } from '@/server/services/wager-report';

export const metadata: Metadata = { title: 'Wager report' };

const PAGE = 100;

type Params = { from?: string; to?: string; sort?: string; page?: string };

export default async function WagerReportAdmin({ searchParams }: { searchParams: Promise<Params> }) {
  // Real Roobet names and a call to Roobet, so don't lean on the layout's check alone.
  if (!hasRole(await getCurrentUser(), 'mod')) notFound();

  const params = await searchParams;
  const presets = rangePresets();
  const asked = params.from !== undefined || params.to !== undefined;
  const from = parseDay(params.from);
  const to = parseDay(params.to);
  const problem = !asked ? null : !from || !to ? 'Pick both a start and an end date.' : from > to ? 'The start date is after the end date.' : null;
  // With no dates in the URL, open on the month so far.
  const range: DayRange | null = !asked ? { from: presets[0].from, to: presets[0].to } : problem ? null : { from: from!, to: to! };
  const sort = params.sort === 'wagered' ? 'wagered' : 'weighted';

  const report = range ? await wagerReport(range) : null;
  const players = report ? (sort === 'wagered' ? [...report.players].sort((a, b) => b.wagered - a.wagered) : report.players) : [];
  const pages = Math.max(1, Math.ceil(players.length / PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(params.page)) || 1));
  const linked = players.filter((p) => p.member).length;

  const linkTo = (next: { sort?: string; page?: number }) =>
    `/admin/wagers?${new URLSearchParams({ ...range, sort: next.sort ?? sort, page: String(next.page ?? 1) })}`;
  const sortHeader = (value: 'weighted' | 'wagered', label: string) => (
    <th style={{ textAlign: 'right' }} aria-sort={sort === value ? 'descending' : undefined}>
      <Link href={linkTo({ sort: value })}>
        {label}
        {sort === value ? ' ↓' : ''}
      </Link>
    </th>
  );

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <span className="kicker">Data</span>
        <h1 className="admin__title">Wager report</h1>
        <p className="admin__sub">Pick a start and end date to see the weighted wager, unweighted wager and players under STZY in that time.</p>
      </div>

      <div className="card stack" style={{ gap: 14 }}>
        <form className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }} key={`${range?.from}:${range?.to}`}>
          <div className="field">
            <label htmlFor="wr-from">Start date</label>
            <input id="wr-from" className="input" type="date" name="from" required defaultValue={range?.from ?? from ?? ''} />
          </div>
          <div className="field">
            <label htmlFor="wr-to">End date</label>
            <input id="wr-to" className="input" type="date" name="to" required defaultValue={range?.to ?? to ?? ''} />
          </div>
          <button className="btn btn--primary">Show</button>
        </form>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {presets.map((p) => {
            const active = p.from === range?.from && p.to === range?.to;
            return (
              <Link
                key={p.label}
                className={`btn ${active ? 'btn--primary' : 'btn--secondary'}`}
                aria-current={active ? 'true' : undefined}
                href={`/admin/wagers?${new URLSearchParams({ from: p.from, to: p.to })}`}
              >
                {p.label}
              </Link>
            );
          })}
        </div>
      </div>

      {problem ? <p className="notice notice--danger">{problem}</p> : null}

      {report && range ? (
        <>
          {report.source === 'stored' ? (
            <p className="notice notice--danger">
              Roobet couldn&apos;t be reached, so this adds up the days saved on the site. Days before the site started syncing are missing.
            </p>
          ) : null}

          <section className="admin-kpis">
            <div className="kpi">
              <div className="kpi__label">Weighted wager</div>
              <div className="kpi__value kpi__value--accent">{formatUsd(report.weighted)}</div>
              <div className="kpi__note">low-edge games count for less</div>
            </div>
            <div className="kpi">
              <div className="kpi__label">Unweighted wager</div>
              <div className="kpi__value kpi__value--gold">{formatUsd(report.wagered)}</div>
              <div className="kpi__note">raw Roobet wager</div>
            </div>
            <div className="kpi">
              <div className="kpi__label">Players</div>
              <div className="kpi__value">{players.length.toLocaleString('en-US')}</div>
              <div className="kpi__note">{linked} linked to a member here</div>
            </div>
            <div className="kpi">
              <div className="kpi__label">Period</div>
              <div className="kpi__value">
                {dayCount(range).toLocaleString('en-US')} {dayCount(range) === 1 ? 'day' : 'days'}
              </div>
              <div className="kpi__note">
                {dateShort(range.from)} – {dateShort(range.to)}
              </div>
            </div>
          </section>

          {players.length === 0 ? (
            <div className="emptyq">Nobody wagered under STZY in this period.</div>
          ) : (
            <div className="card" style={{ padding: '6px 12px' }}>
              <div className="table-wrap">
                <table className="table" style={{ minWidth: 620 }}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Roobet name</th>
                      <th>Member</th>
                      {sortHeader('weighted', 'Weighted wager')}
                      {sortHeader('wagered', 'Unweighted wager')}
                    </tr>
                  </thead>
                  <tbody>
                    {players.slice((page - 1) * PAGE, page * PAGE).map((p, i) => (
                      <tr key={p.uid}>
                        <td className="num meta">{(page - 1) * PAGE + i + 1}</td>
                        <td>{p.username}</td>
                        <td>
                          {p.member ? (
                            <Link className="person-link" href={profilePath(p.member)}>
                              {displayName(p.member)}
                            </Link>
                          ) : (
                            <span className="meta">Not linked</span>
                          )}
                        </td>
                        <td className="num" style={{ textAlign: 'right' }}>
                          {formatUsd(p.weighted)}
                        </td>
                        <td className="num" style={{ textAlign: 'right' }}>
                          {formatUsd(p.wagered)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {pages > 1 ? (
            <div className="row" style={{ gap: 8 }}>
              {page > 1 ? (
                <Link className="btn btn--secondary" href={linkTo({ page: page - 1 })}>
                  ← Previous
                </Link>
              ) : null}
              <span className="meta">
                Page {page} of {pages}
              </span>
              {page < pages ? (
                <Link className="btn btn--secondary" href={linkTo({ page: page + 1 })}>
                  Next →
                </Link>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      <p className="meta" style={{ maxWidth: '72ch' }}>
        Roobet only, straight from Roobet&apos;s own figures. Both dates are included and days run midnight to midnight UTC. Double-points
        extras aren&apos;t added.
      </p>
    </div>
  );
}
