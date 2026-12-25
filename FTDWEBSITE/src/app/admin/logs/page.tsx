import Link from 'next/link';
import { desc, like } from 'drizzle-orm';
import { Empty, PageTitle, Panel } from '@/components/admin/fields';
import { crewDateTimeLabel } from '@/lib/format';
import { db } from '@/server/db';
import { adminLog } from '@/server/db/schema';
import { masterContext, param } from '../_lib';

export const metadata = { title: 'Admin log' };

/** Filters by the first part of the action key. */
const AREAS = { all: 'Everything', leaderboard: 'Leaderboard' } as const;
type Area = keyof typeof AREAS;

const ACTION_LABEL: Record<string, string> = {
  'leaderboard.wager.add': 'Manual wager',
  'leaderboard.wager.remove': 'Wager removed',
  'leaderboard.board': 'Board settings',
};

const LIMIT = 300;

export default async function AdminLogs({ searchParams }: PageProps<'/admin/logs'>) {
  await masterContext();
  const sp = await searchParams;
  const area: Area = (param(sp.area) ?? '') in AREAS ? (param(sp.area) as Area) : 'all';

  const rows = await db
    .select()
    .from(adminLog)
    .where(area === 'all' ? undefined : like(adminLog.action, `${area}.%`))
    .orderBy(desc(adminLog.createdAt))
    .limit(LIMIT);

  return (
    <>
      <PageTitle
        eyebrow="Site"
        title="Admin log"
        description="Every manual change made in the control room — who made it, when, and what it changed. Entries can't be edited or deleted. Times are German time."
      />

      <nav className="chips adm-filter" aria-label="Area">
        {(Object.keys(AREAS) as Area[]).map((a) => (
          <Link key={a} className="chip" href={a === 'all' ? '/admin/logs' : `/admin/logs?area=${a}`} aria-current={a === area ? 'page' : undefined} scroll={false}>
            {AREAS[a]}
          </Link>
        ))}
      </nav>

      <Panel title={rows.length === LIMIT ? `Latest ${LIMIT} entries` : `${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`}>
        {rows.length ? (
          <div className="table-scroll">
            <table className="adm-table adm-log">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>Type</th>
                  <th>What changed</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="adm-log__when tabular">{crewDateTimeLabel(r.createdAt)}</td>
                    <td>{r.actorName}</td>
                    <td>
                      <span className="adm-log__tag">{ACTION_LABEL[r.action] ?? r.action}</span>
                    </td>
                    <td>
                      <p className="adm-log__summary">{r.summary}</p>
                      {r.detail ? (
                        <ul className="adm-log__detail">
                          {r.detail.split('\n').map((line, i) => (
                            <li key={i}>{line}</li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>Nothing logged yet. Manual leaderboard changes will show up here.</Empty>
        )}
      </Panel>
    </>
  );
}
