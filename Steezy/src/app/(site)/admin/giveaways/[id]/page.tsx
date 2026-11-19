import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/admin/Flash';
import { GiveawayForm } from '@/components/admin/DrawForms';
import { deleteGiveaway, giveawayStep, markGiveawayPaid, stopGiveawayRepeat } from '@/server/actions/draws';
import { ConfirmSubmit } from '@/components/admin/ConfirmSubmit';
import { entrantNames, entryCount, getGiveaway, getGiveawayWinners, nextRoundOf } from '@/server/services/giveaways';
import { getRaffle, ticketableRaffles } from '@/server/services/raffles';
import { liveOverlayToken } from '@/server/services/overlay';
import { AutoRefresh } from '@/components/AutoRefresh';
import { siteUrl } from '@/lib/env';
import { ordinal } from '@/lib/format';
import { CopyLink } from '@/components/admin/CopyLink';

export const metadata: Metadata = { title: 'Giveaway' };

const NEXT: Record<string, { step: string; label: string; note: string }> = {
  draft: { step: 'open', label: 'Open giveaway', note: 'Starts taking entries, publishes the seed fingerprint and pops up on OBS.' },
  scheduled: { step: 'opennow', label: 'Open entries now', note: 'Counting down on OBS. Entries open by themselves when it reaches zero; this skips the wait.' },
  open: { step: 'close', label: 'Close entries', note: 'Freezes the entry list so you can draw by hand.' },
  closed: { step: 'draw', label: 'Draw winner', note: 'The overlay plays the draw and shows the winner straight away.' },
};

export default async function GiveawayAdmin({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const flash = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const g = await getGiveaway(id);
  if (!g) notFound();
  const [count, names, winners, overlayToken, raffles, nextRound] = await Promise.all([
    entryCount(id),
    entrantNames(id, 200),
    getGiveawayWinners(id),
    liveOverlayToken(),
    ticketableRaffles(),
    nextRoundOf(id),
  ]);
  const linkedRaffle = g.raffleId ? await getRaffle(g.raffleId) : null;
  const next = g.status === 'draft' && g.waitMinutes ? { ...NEXT.draft, label: `Start ${g.waitMinutes}-minute countdown` } : NEXT[g.status];
  const timerNote =
    g.status === 'draft' && g.waitMinutes && g.timerMinutes
      ? `Starts a ${g.waitMinutes}-minute countdown on OBS. Then entries open for ${g.timerMinutes} minute${g.timerMinutes === 1 ? "" : "s"} and the winner is drawn automatically.`
      : g.status === 'scheduled' && g.opensAt
        ? `Counting down on OBS: entries open at ${g.opensAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} for ${g.timerMinutes} minute${g.timerMinutes === 1 ? "" : "s"}, then it draws. “Open entries now” skips the wait.`
        : g.status === 'draft' && g.timerMinutes
      ? `Starts taking entries, publishes the seed fingerprint and pops up on OBS. The winner is drawn automatically ${g.timerMinutes} minutes later.`
      : g.status === 'open' && g.closesAt
        ? 'The winner is drawn automatically when the timer runs out. Only close entries to stop it early and draw by hand.'
        : null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      {g.status === 'open' || g.status === 'scheduled' ? <AutoRefresh seconds={3} /> : null}
      <div>
        <Link href="/admin/giveaways" className="meta">
          ← Giveaways
        </Link>
        <h1 className="admin__title">{g.prize}</h1>
        <p className="meta">
          {g.title} · status {g.status} · {count} entries
        </p>
      </div>
      <Flash {...flash} />

      {next ? (
        <section className="card row" style={{ justifyContent: 'space-between' }}>
          <span className="meta" style={{ flex: '1 1 300px' }}>
            {timerNote ?? next.note}
          </span>
          <form action={giveawayStep}>
            <input type="hidden" name="id" value={g.id} />
            <input type="hidden" name="step" value={next.step} />
            <button className="btn btn--primary" type="submit">
              {next.label}
            </button>
          </form>
        </section>
      ) : null}

      {linkedRaffle || g.rounds > 1 || nextRound ? (
        <section className="card row" style={{ justifyContent: 'space-between' }}>
          <span className="meta" style={{ flex: '1 1 300px' }}>
            {linkedRaffle ? (
              <>
                Each winner gets {g.raffleTicketCount} ticket{g.raffleTicketCount === 1 ? '' : 's'} in{' '}
                <Link href={`/admin/raffles/${linkedRaffle.id}`}>{linkedRaffle.name}</Link> automatically when drawn.{' '}
              </>
            ) : null}
            {g.rounds > 1 ? `Round ${g.round} of ${g.rounds}. ${g.round < g.rounds ? 'The next round opens as soon as this one is drawn.' : 'This is the last round.'}` : null}
            {nextRound ? (
              <>
                {' '}
                Next: <Link href={`/admin/giveaways/${nextRound.id}`}>round {nextRound.round} ({nextRound.status})</Link>
              </>
            ) : null}
          </span>
          {g.round < g.rounds && g.status !== 'drawn' ? (
            <form action={stopGiveawayRepeat}>
              <input type="hidden" name="id" value={g.id} />
              <button className="btn btn--secondary" type="submit">
                Stop remaining rounds
              </button>
            </form>
          ) : null}
        </section>
      ) : null}

      <section className="card stack" style={{ gap: 8 }}>
        <strong>OBS browser source</strong>
        <CopyLink value={siteUrl(`/overlay/live/${overlayToken}`)} />
        <span className="meta">The same link for every giveaway: add it to OBS once as a 900×200 browser source. Keep this link private.</span>
        {g.seedHash ? (
          <>
            <span className="meta">Seed fingerprint</span>
            <code className="hash">{g.seedHash}</code>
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
              {w.paidAt ? (
                <span className="tag tag--accent">Paid</span>
              ) : (
                <form action={markGiveawayPaid}>
                  <input type="hidden" name="giveawayId" value={g.id} />
                  <input type="hidden" name="position" value={w.position} />
                  <input type="hidden" name="back" value={`/admin/giveaways/${g.id}`} />
                  <button className="btn btn--secondary" type="submit">
                    Mark paid
                  </button>
                </form>
              )}
            </div>
          ))}
        </section>
      ) : null}

      <section className="card stack">
        <strong>Settings</strong>
        <GiveawayForm giveaway={g} raffles={raffles} />
      </section>

      <section className="card stack" style={{ gap: 8 }}>
        <strong>Entries · {count}</strong>
        <p className="meta" style={{ lineHeight: 1.8 }}>
          {names.length ? names.join(' · ') : 'No entries yet.'}
          {count > names.length ? ` · and ${count - names.length} more` : ''}
        </p>
      </section>

      <section className="card row" style={{ justifyContent: 'space-between' }}>
        <span className="meta" style={{ flex: '1 1 300px' }}>
          Deletes the giveaway with its entries and winners. Can&apos;t be undone.
        </span>
        <form action={deleteGiveaway}>
          <input type="hidden" name="id" value={g.id} />
          <ConfirmSubmit
            className="btn btn--danger"
            message={
              winners.some((w) => !w.paidAt)
                ? `Delete “${g.prize}”? It has unpaid winners, and they'll disappear from Payouts too.`
                : `Delete “${g.prize}” and its ${count} entries?`
            }
          >
            Delete giveaway
          </ConfirmSubmit>
        </form>
      </section>
    </div>
  );
}
