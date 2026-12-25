import Link from 'next/link';
import { Empty, Field, FormGrid, PageTitle, Panel } from '@/components/admin/fields';
import { ActionButton, AdminForm, DateTimeField } from '@/components/admin/kit';
import { PayoutTable } from '@/components/admin/PayoutTable';
import { Icon } from '@/components/ui/Icon';
import { CREW_TIME_ZONE, crewDateTimeLabel, placeLabel, usd } from '@/lib/format';
import { deleteWagerAdjustment, saveBoard, saveWagerAdjustment } from '@/server/actions/staff';
import {
  DEFAULT_LEADERBOARD_SITE,
  LEADERBOARD_SITES,
  LEADERBOARD_SITE_LABEL,
  getLeaderboard,
  isLeaderboardSite,
  type LeaderboardSite,
} from '@/server/services/content';
import { DEFAULT_PRIZE_LADDER, getAdjustments, getLastSyncResult, parsePrizeLadder, raceWindow } from '@/server/services/leaderboard-sync';
import { iso, masterContext, param } from '../_lib';

export const metadata = { title: 'Leaderboard' };

/**
 * A sync error without the HTML page Stake sends back. A Cloudflare "Just a
 * moment…" page means the request was blocked as a bot, not a bad key.
 */
function readableError(message: string | undefined) {
  if (!message) return 'unknown error';
  const htmlAt = message.indexOf('<');
  if (htmlAt < 0) return message;
  const head = message.slice(0, htmlAt).replace(/[:\s]+$/, '');
  return /just a moment/i.test(message) ? `${head} — blocked by Stake's Cloudflare bot check` : head;
}

/** Places climbed or dropped since the last sync. */
function Movement({ value }: { value: number | null }) {
  if (value === null) return <span className="adm-move adm-move--new">New</span>;
  if (value === 0) return <span className="adm-move muted">—</span>;
  const up = value > 0;
  return (
    <span className={`adm-move ${up ? 'adm-move--up' : 'adm-move--down'}`}>
      <Icon name={up ? 'caret-up' : 'caret-down'} />
      {Math.abs(value)}
      <span className="sr-only">{up ? ' places up' : ' places down'}</span>
    </span>
  );
}

export default async function AdminLeaderboard({ searchParams }: PageProps<'/admin/leaderboard'>) {
  await masterContext();
  const sp = await searchParams;
  const period: LeaderboardSite = isLeaderboardSite(param(sp.board)) ? (param(sp.board) as LeaderboardSite) : DEFAULT_LEADERBOARD_SITE;

  const { board, entries } = await getLeaderboard(period, 100);
  const adjustments = await getAdjustments(period, raceWindow(board ?? undefined));
  const sync = getLastSyncResult()?.[period];
  const syncNote = !sync
    ? 'No sync has run since the server started.'
    : sync.ok
      ? `Last synced ${crewDateTimeLabel(sync.syncedAt)} from the ${sync.source === 'sheet' ? 'affiliate sheet' : 'Stake API'} — ${sync.entries} players.`
      : `Last sync ${crewDateTimeLabel(sync.syncedAt)} failed: ${readableError(sync.skipped ?? sync.error)}`;
  const apiNote = sync?.apiError && sync.source === 'sheet' ? `The Stake API failed, so the sheet was used: ${readableError(sync.apiError)}` : null;
  const paid = entries.reduce((sum, e) => sum + (e.prize ?? 0), 0);
  const payingPlaces = entries.filter((e) => e.prize).length;

  return (
    <>
      <PageTitle
        eyebrow="Site"
        title="Wager leaderboard"
        description="Stake.com and Stake.eu are separate races with their own prizes, each pulled from its site's affiliate API. Masked handles (vi***ro) keep members anonymous in public."
      />

      <nav className="chips adm-filter" aria-label="Stake site">
        {LEADERBOARD_SITES.map((s) => (
          <Link key={s} className="chip" href={`/admin/leaderboard?board=${s}`} aria-current={s === period ? 'page' : undefined} scroll={false}>
            {LEADERBOARD_SITE_LABEL[s]}
          </Link>
        ))}
      </nav>

      <Panel title={`${LEADERBOARD_SITE_LABEL[period]} — board settings`}>
        <p className="adm-note">{syncNote}</p>
        {apiNote ? <p className="adm-note">{apiNote}</p> : null}
        <AdminForm action={saveBoard} submitLabel="Save board" key={`board-${period}`}>
          <input type="hidden" name="period" value={period} />
          <FormGrid>
            <Field name="label" label="Label" value={board?.label ?? LEADERBOARD_SITE_LABEL[period]} required />
            <Field name="subtitle" label="Subtitle" value={board?.subtitle} placeholder="Monthly race · prizes paid on the 1st" />
            <DateTimeField
              name="startsAt"
              label="Starts (German time)"
              value={board?.customWindow ? iso(board.startsAt) : null}
              timeZone={CREW_TIME_ZONE}
              hint="Leave both empty to follow the calendar month."
            />
            <DateTimeField
              name="endsAt"
              label="Ends (German time)"
              value={board?.customWindow ? iso(board.endsAt) : null}
              timeZone={CREW_TIME_ZONE}
              hint={
                board?.endsAt
                  ? `Now running ${board.startsAt ? crewDateTimeLabel(board.startsAt) : '…'} → ${crewDateTimeLabel(board.endsAt)}${board.customWindow ? '' : ' (calendar month)'}.`
                  : 'Leave empty for an all-time board.'
              }
            />
            <Field name="totalWagered" label="Community total wagered ($)" value={board?.totalWagered ?? 0} type="number" required />
            <Field name="nextTarget" label="Next community target ($)" value={board?.nextTarget ?? 0} type="number" required />
            <Field name="nextReward" label="Next reward" value={board?.nextReward} placeholder="Unlocks a $1,000 bonus prize tier" />
          </FormGrid>
          <div className="field">
            <p className="field__label">Payouts</p>
            <PayoutTable name="prizeLadder" initial={board ? parsePrizeLadder(board.prizeLadder) : DEFAULT_PRIZE_LADDER} />
          </div>
        </AdminForm>
      </Panel>

      <Panel title="Manual wager">
        <p className="adm-note">
          Wager the feed missed. It is added on top of what Stake reports at every sync, counts for this race only, and drops off
          when the race ends. Use a negative amount to take wager off.
        </p>
        <AdminForm action={saveWagerAdjustment} submitLabel="Add wager" resetOnSuccess key={`adj-${period}`}>
          <input type="hidden" name="site" value={period} />
          <FormGrid>
            <Field name="username" label="Stake username" required placeholder="Full username, e.g. Fatguysforever" />
            <Field name="amount" label="Wager ($)" required placeholder="29,071" />
            <Field name="note" label="Note" placeholder="Why it was added" />
          </FormGrid>
        </AdminForm>
        {adjustments.length ? (
          <div className="table-scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Player</th>
                  <th>Wager</th>
                  <th>Note</th>
                  <th>Added</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {adjustments.map((a) => (
                  <tr key={a.id}>
                    <td>{a.username}</td>
                    <td className="tabular">{usd(a.amount)}</td>
                    <td>{a.note || '—'}</td>
                    <td>{crewDateTimeLabel(a.createdAt)}</td>
                    <td className="adm-table__actions">
                      <ActionButton action={deleteWagerAdjustment} id={a.id} label="Remove" confirm="Confirm remove" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Panel>

      <Panel title={`Standings · ${entries.length} players`}>
        <p className="adm-note">
          Pulled from Stake every five minutes, so rows can't be edited here — add or take off wager with Manual wager above.
          {paid ? ` ${usd(paid)} pays out across the top ${payingPlaces}.` : ''}
        </p>
        {entries.length ? (
          <div className="table-scroll">
            <table className="adm-table adm-standings">
              <thead>
                <tr>
                  <th>Place</th>
                  <th>Player</th>
                  <th className="num">Wagered</th>
                  <th className="num">Payout</th>
                  <th className="num">Move</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className={e.prize ? 'is-paid' : ''}>
                    <td>
                      <span className={`adm-place ${e.rank <= 3 ? `adm-place--${e.rank}` : ''}`}>{placeLabel(e.rank)}</span>
                    </td>
                    <td className="adm-standings__player">{e.username}</td>
                    <td className="num tabular">{usd(e.wagered)}</td>
                    <td className="num tabular">{e.prize ? <b className="adm-standings__prize">{usd(e.prize)}</b> : <span className="muted">—</span>}</td>
                    <td className="num">
                      <Movement value={e.movement} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No standings on this board yet.</Empty>
        )}
      </Panel>
    </>
  );
}
