import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/admin/Flash';
import { RaffleForm } from '@/components/admin/DrawForms';
import { deleteRaffle, giveRaffleTickets, markRafflePrizePaid, raffleStep, setMemberReferrer, undoRaffleTickets } from '@/server/actions/draws';
import { ConfirmSubmit } from '@/components/admin/ConfirmSubmit';
import { getRaffle, getRaffleWinners, getTickets, listGrants, referralWorth } from '@/server/services/raffles';
import { listReferrals } from '@/server/services/referrals';
import { siteUrl } from '@/lib/env';
import { formatAgo, formatUsd, ordinal, prizeName } from '@/lib/format';
import { CopyLink } from '@/components/admin/CopyLink';

export const metadata: Metadata = { title: 'Raffle' };

const NEXT: Record<string, { step: string; label: string; note: string }> = {
  draft: { step: 'open', label: 'Open raffle', note: 'Publishes the seed fingerprint. The rules can’t be edited after this.' },
  open: { step: 'close', label: 'Close now', note: 'Freezes ticket counts. Happens automatically at the end date.' },
  closed: { step: 'draw', label: 'Draw winners', note: 'Do this live: the overlay animates the draw and reveals the seed.' },
};

export default async function RaffleAdmin({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const flash = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const raffle = await getRaffle(id);
  if (!raffle) notFound();
  const [tickets, winners, grants, referrals, worth] = await Promise.all([
    getTickets(raffle),
    getRaffleWinners(id),
    listGrants(id),
    raffle.referralTickets ? listReferrals() : Promise.resolve([]),
    raffle.referralTickets ? referralWorth(raffle) : Promise.resolve(new Map<string, { wagered: number; tickets: number }>()),
  ]);
  // Referral tickets already added, per referrer, to compare with what their friends are worth.
  const referralGiven = new Map<string, number>();
  for (const t of tickets) if (t.referralTickets) referralGiven.set(t.userId, t.referralTickets);
  const back = `/admin/raffles/${raffle.id}`;
  const sum = (k: 'wagerTickets' | 'referralTickets' | 'streamTickets' | 'manualTickets') => tickets.reduce((s, t) => s + t[k], 0);
  const publicPath = raffle.slug === 'christmas' ? '/christmas' : raffle.slug ? `/raffles/${raffle.slug}` : null;
  const next = NEXT[raffle.status];
  const total = tickets.reduce((s, t) => s + t.tickets, 0);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <Link href="/admin/raffles" className="meta">
          ← Raffles
        </Link>
        <h1 className="admin__title">{raffle.name}</h1>
        <p className="meta">
          Status: {raffle.status} · {total.toLocaleString('en-US')} tickets · {tickets.length} players
          {publicPath ? (
            <>
              {' '}
              · public page <Link href={publicPath}>{publicPath}</Link>
            </>
          ) : null}
        </p>
        <p className="meta">
          From wagers {sum('wagerTickets')} · referrals {sum('referralTickets')} · stream {sum('streamTickets')} · staff {sum('manualTickets')}
        </p>
      </div>
      <Flash {...flash} />

      {next ? (
        <section className="card row" style={{ justifyContent: 'space-between' }}>
          <span className="meta" style={{ flex: '1 1 300px' }}>
            {next.note}
          </span>
          <form action={raffleStep}>
            <input type="hidden" name="id" value={raffle.id} />
            <input type="hidden" name="step" value={next.step} />
            <button className="btn btn--primary" type="submit">
              {next.label}
            </button>
          </form>
        </section>
      ) : null}

      <section className="card stack" style={{ gap: 8 }}>
        <strong>OBS browser source</strong>
        <CopyLink value={siteUrl(`/overlay/raffle/${raffle.overlayToken}`)} />
        <span className="meta">1920×1080, transparent background. Keep this link private — anyone with it can watch the overlay.</span>
        {raffle.seedHash ? (
          <>
            <span className="meta">Seed fingerprint</span>
            <code className="hash">{raffle.seedHash}</code>
          </>
        ) : null}
      </section>

      {winners.length ? (
        <section className="card">
          <strong>Winners</strong>
          {winners.map((w) => (
            <div key={w.position} className="admin-row">
              <div className="admin-row__body">
                {ordinal(w.position)} · {w.name}
              </div>
              <span className="num" style={{ color: 'var(--color-accent)' }}>
                {prizeName(w.prize, w.prizeLabel)}
              </span>
              {w.paidAt ? (
                <span className="tag tag--accent">Paid</span>
              ) : (
                <form action={markRafflePrizePaid}>
                  <input type="hidden" name="raffleId" value={raffle.id} />
                  <input type="hidden" name="position" value={w.position} />
                  <input type="hidden" name="back" value={`/admin/raffles/${raffle.id}`} />
                  <button className="btn btn--secondary" type="submit">
                    Mark paid
                  </button>
                </form>
              )}
            </div>
          ))}
        </section>
      ) : null}

      {raffle.status !== 'drawn' ? (
        <section className="card stack">
          <strong>Give or remove tickets</strong>
          <p className="meta" style={{ margin: 0 }}>
            For referral claims, stream giveaways run outside the site, or corrections. Use a negative number to take tickets away. Giveaways
            linked to this raffle add their tickets on their own.
          </p>
          <form action={giveRaffleTickets} className="stack" style={{ gap: 14 }}>
            <input type="hidden" name="raffleId" value={raffle.id} />
            <div className="form-grid">
              <div className="field">
                <label htmlFor="t-member">Member (Kick, Discord or Telegram name)</label>
                <input id="t-member" name="member" className="input" required autoComplete="off" />
              </div>
              <div className="field">
                <label htmlFor="t-n">Tickets</label>
                <input id="t-n" name="tickets" type="number" step="1" min="-1000" max="1000" className="input" defaultValue={1} required />
              </div>
              <div className="field">
                <label htmlFor="t-source">Type</label>
                <select id="t-source" name="source" className="input" defaultValue="stream">
                  <option value="stream">Stream giveaway</option>
                  <option value="referral">Referral</option>
                  <option value="manual">Staff adjustment</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="t-reason">Reason (the member sees it)</label>
                <input id="t-reason" name="reason" className="input" placeholder="Stream giveaway, 21 Dec 8pm" required />
              </div>
            </div>
            <div>
              <button className="btn btn--primary" type="submit">
                Save tickets
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="card">
        <strong>Ticket history · referral, stream and staff · {grants.length}</strong>
        {grants.length === 0 ? (
          <p className="meta" style={{ marginTop: 8 }}>
            None yet. Wager tickets are counted automatically and aren&apos;t listed here.
          </p>
        ) : null}
        {grants.map((g) => (
          <div key={g.id} className="admin-row">
            <div className="admin-row__body">
              <div style={{ fontWeight: 500 }}>
                {g.tickets > 0 ? '+' : '−'}
                {Math.abs(g.tickets)} · {g.name}
              </div>
              <div className="meta">
                {g.source === 'stream' ? 'Stream giveaway' : g.source === 'referral' ? 'Referral' : 'Staff adjustment'}
                {g.reason ? ` · ${g.reason}` : ''} · {g.staffName ? `by ${g.staffName}` : g.giveawayId ? 'automatic' : 'system'} · {formatAgo(g.at)}
                {g.giveawayId ? (
                  <>
                    {' '}
                    · <Link href={`/admin/giveaways/${g.giveawayId}`}>giveaway</Link>
                  </>
                ) : null}
              </div>
            </div>
            {raffle.status !== 'drawn' ? (
              <form action={undoRaffleTickets}>
                <input type="hidden" name="raffleId" value={raffle.id} />
                <input type="hidden" name="grantId" value={g.id} />
                <ConfirmSubmit className="btn btn--secondary" message={`Undo ${g.tickets > 0 ? '+' : ''}${g.tickets} for ${g.name}?`}>
                  Undo
                </ConfirmSubmit>
              </form>
            ) : null}
          </div>
        ))}
      </section>

      {raffle.referralTickets ? (
        <section className="card stack">
          <strong>Referrals · {referrals.length}</strong>
          <p className="meta" style={{ margin: 0 }}>
            Members are linked by a referral link, or by typing a code in their first 14 days. You can set or clear anyone&apos;s referrer here (leave
            “Referred by” empty to clear it). Referral tickets are added by hand above (Type: Referral) when a member claims them. “Worth” is the
            friend&apos;s weighted wager in the raffle window, one ticket per {formatUsd(raffle.usdPerTicket)}; the referrer&apos;s “Added” is what
            they&apos;ve been given for all their friends so far.
          </p>
          <form action={setMemberReferrer} className="row" style={{ gap: 10, alignItems: 'flex-end' }}>
            <input type="hidden" name="back" value={back} />
            <div className="field" style={{ flex: '1 1 200px' }}>
              <label htmlFor="ref-member">Member</label>
              <input id="ref-member" name="member" className="input" required autoComplete="off" />
            </div>
            <div className="field" style={{ flex: '1 1 200px' }}>
              <label htmlFor="ref-by">Referred by</label>
              <input id="ref-by" name="referrer" className="input" autoComplete="off" />
            </div>
            <button className="btn btn--secondary" type="submit">
              Save referral
            </button>
          </form>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Referred by</th>
                  <th>Roobet</th>
                  <th style={{ textAlign: 'right' }}>Weighted wager</th>
                  <th style={{ textAlign: 'right' }}>Worth</th>
                  <th style={{ textAlign: 'right' }}>Referrer added</th>
                  <th style={{ textAlign: 'right' }}>When</th>
                </tr>
              </thead>
              <tbody>
                {referrals.map((r) => (
                  <tr key={r.userId}>
                    <td>{r.name}</td>
                    <td>{r.referrerName}</td>
                    <td>{r.roobetApproved ? <span className="tag tag--accent">Approved</span> : <span className="tag tag--neutral">Not linked</span>}</td>
                    <td className="num" style={{ textAlign: 'right' }}>
                      {formatUsd(worth.get(r.userId)?.wagered ?? 0)}
                    </td>
                    <td className="num" style={{ textAlign: 'right' }}>
                      {worth.get(r.userId)?.tickets ?? 0}
                    </td>
                    <td className="num meta" style={{ textAlign: 'right' }}>
                      {referralGiven.get(r.referrerId) ?? 0}
                    </td>
                    <td className="meta" style={{ textAlign: 'right' }}>
                      {r.referredAt ? formatAgo(r.referredAt) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {referrals.length === 0 ? (
              <p className="meta" style={{ padding: 8 }}>
                No referrals yet.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="card stack">
        <strong>Settings</strong>
        <RaffleForm raffle={raffle} />
      </section>

      <section className="card">
        <strong>{raffle.status === 'open' || raffle.status === 'draft' ? 'Tickets right now' : 'Frozen tickets'}</strong>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Member</th>
                <th style={{ textAlign: 'right' }}>Wagered</th>
                <th style={{ textAlign: 'right' }}>Wager</th>
                <th style={{ textAlign: 'right' }}>Referral</th>
                <th style={{ textAlign: 'right' }}>Stream</th>
                <th style={{ textAlign: 'right' }}>Staff</th>
                <th style={{ textAlign: 'right' }}>Total</th>
                <th style={{ textAlign: 'right' }}>Share</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map((t) => (
                <tr key={t.userId}>
                  <td>{t.name}</td>
                  <td className="num" style={{ textAlign: 'right' }}>
                    {formatUsd(t.wagered)}
                  </td>
                  <td className="num" style={{ textAlign: 'right' }}>
                    {t.wagerTickets}
                  </td>
                  <td className="num" style={{ textAlign: 'right' }}>
                    {t.referralTickets}
                  </td>
                  <td className="num" style={{ textAlign: 'right' }}>
                    {t.streamTickets}
                  </td>
                  <td className="num" style={{ textAlign: 'right' }}>
                    {t.manualTickets}
                  </td>
                  <td className="num" style={{ textAlign: 'right', fontWeight: 600 }}>
                    {t.tickets}
                  </td>
                  <td className="num meta" style={{ textAlign: 'right' }}>
                    {((t.tickets / total) * 100).toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {tickets.length === 0 ? <p className="meta" style={{ padding: 8 }}>No tickets yet.</p> : null}
        </div>
      </section>

      <section className="card row" style={{ justifyContent: 'space-between' }}>
        <span className="meta" style={{ flex: '1 1 300px' }}>
          Deletes the raffle with its tickets and winners. Can&apos;t be undone.
        </span>
        <form action={deleteRaffle}>
          <input type="hidden" name="id" value={raffle.id} />
          <ConfirmSubmit
            className="btn btn--danger"
            message={
              winners.some((w) => !w.paidAt && (w.prize > 0 || w.prizeLabel))
                ? `Delete “${raffle.name}”? It has unpaid winners, and they'll disappear from Payouts too.`
                : `Delete “${raffle.name}”?`
            }
          >
            Delete raffle
          </ConfirmSubmit>
        </form>
      </section>
    </div>
  );
}
