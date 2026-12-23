import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { dayCount, parseDay, rangePresets, type DayRange } from '@/lib/date-range';
import { dateShort, formatUsd } from '@/lib/format';
import { getCurrentUser, hasRole } from '@/server/auth/session';
import { packdrawReport } from '@/server/services/packdraw-report';

export const metadata: Metadata = { title: 'Packdraw' };

const PAGE = 100;

type Params = { from?: string; to?: string; page?: string };

export default async function PackdrawAdmin({ searchParams }: { searchParams: Promise<Params> }) {
  // Real names and a call to Packdraw, so don't lean on the layout's check alone.
  if (!hasRole(await getCurrentUser(), 'mod')) notFound();

  const params = await searchParams;
  const presets = rangePresets();
  const asked = params.from !== undefined || params.to !== undefined;
  const from = parseDay(params.from);
  const to = parseDay(params.to);
  const problem = !asked ? null : !from || !to ? 'Pick both a start and an end date.' : from > to ? 'The start date is after the end date.' : null;
  // With no dates in the URL, open on the month so far.
  const range: DayRange | null = !asked ? { from: presets[0].from, to: presets[0].to } : problem ? null : { from: from!, to: to! };

  const report = range ? await packdrawReport(range) : null;
  const players = report?.ok ? report.rows : [];
  const total = players.reduce((sum, p) => sum + p.wagered, 0);
  const wagering = players.filter((p) => p.wagered > 0).length;
  const pages = Math.max(1, Math.ceil(players.length / PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(params.page)) || 1));
  const linkTo = (r: DayRange, p = 1) => `/admin/packdraw?${new URLSearchParams({ from: r.from, to: r.to, page: String(p) })}`;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <span className="kicker">Data</span>
        <h1 className="admin__title">Packdraw</h1>
        <p className="admin__sub">Every player under code STZY on Packdraw, with their user ID and wager for the dates you pick.</p>
      </div>

      <div className="card stack" style={{ gap: 14 }}>
        <form className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }} key={`${range?.from}:${range?.to}`}>
          <div className="field">
            <label htmlFor="pd-from">Start date</label>
            <input id="pd-from" className="input" type="date" name="from" required defaultValue={range?.from ?? from ?? ''} />
          </div>
          <div className="field">
            <label htmlFor="pd-to">End date</label>
            <input id="pd-to" className="input" type="date" name="to" required defaultValue={range?.to ?? to ?? ''} />
          </div>
          <button className="btn btn--primary">Show</button>
        </form>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {presets.map((p) => {
            const active = p.from === range?.from && p.to === range?.to;
            return (
              <Link key={p.label} className={`btn ${active ? 'btn--primary' : 'btn--secondary'}`} aria-current={active ? 'true' : undefined} href={linkTo(p)}>
                {p.label}
              </Link>
            );
          })}
        </div>
      </div>

      {problem ? <p className="notice notice--danger">{problem}</p> : null}
      {report && !report.ok ? <p className="notice notice--danger">{report.error}</p> : null}

      {report?.ok && range ? (
        <>
          <section className="admin-kpis">
            <div className="kpi">
              <div className="kpi__label">Total wager</div>
              <div className="kpi__value kpi__value--accent">{formatUsd(total)}</div>
              <div className="kpi__note">raw Packdraw wager</div>
            </div>
            <div className="kpi">
              <div className="kpi__label">Players</div>
              <div className="kpi__value">{players.length.toLocaleString('en-US')}</div>
              <div className="kpi__note">{wagering.toLocaleString('en-US')} wagered in this period</div>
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
            <div className="emptyq">Packdraw lists nobody under STZY in this period.</div>
          ) : (
            <div className="card" style={{ padding: '6px 12px' }}>
              <div className="table-wrap">
                <table className="table" style={{ minWidth: 640 }}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Username</th>
                      <th>User ID</th>
                      <th>Active</th>
                      <th style={{ textAlign: 'right' }}>Wager</th>
                    </tr>
                  </thead>
                  <tbody>
                    {players.slice((page - 1) * PAGE, page * PAGE).map((p, i) => (
                      <tr key={p.uid}>
                        <td className="num meta">{(page - 1) * PAGE + i + 1}</td>
                        <td>{p.username}</td>
                        <td>{p.uid.startsWith('name:') ? <span className="meta">—</span> : <code>{p.uid}</code>}</td>
                        <td>
                          {p.active === null ? (
                            <span className="meta">—</span>
                          ) : (
                            <span className={`tag ${p.active ? 'tag--accent' : 'tag--neutral'}`}>{p.active ? 'Yes' : 'No'}</span>
                          )}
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
                <Link className="btn btn--secondary" href={linkTo(range, page - 1)}>
                  ← Previous
                </Link>
              ) : null}
              <span className="meta">
                Page {page} of {pages}
              </span>
              {page < pages ? (
                <Link className="btn btn--secondary" href={linkTo(range, page + 1)}>
                  Next →
                </Link>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      <p className="meta" style={{ maxWidth: '72ch' }}>
        Straight from Packdraw&apos;s own figures{report?.ok && report.asOf ? `, as of ${report.asOf.toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}.
        Both dates are included and days run midnight to midnight UTC. Active is Packdraw&apos;s own label; it doesn&apos;t say what counts as active.
      </p>
    </div>
  );
}
