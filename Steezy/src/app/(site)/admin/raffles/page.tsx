import type { Metadata } from 'next';
import Link from 'next/link';
import { Flash, type FlashParams } from '@/components/admin/Flash';
import { RaffleForm, type RafflePreset } from '@/components/admin/DrawForms';
import { ConfirmSubmit } from '@/components/admin/ConfirmSubmit';
import { deleteRaffle } from '@/server/actions/draws';
import { listRaffles } from '@/server/services/raffles';
import { formatUsd } from '@/lib/format';

export const metadata: Metadata = { title: 'Raffles' };

const TAG: Record<string, string> = { draft: 'tag tag--neutral', open: 'tag tag--accent', closed: 'tag tag--warn', drawn: 'tag tag--neutral' };

/** The Christmas giveaway as announced: PS5 + GTA 6 and four more GTA 6 copies, $1,000 weighted per ticket, until 25 December. */
function christmasPreset(): RafflePreset {
  const now = new Date();
  const year = now.getUTCMonth() === 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  return {
    name: 'Steezy Christmas Giveaway',
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
    end: new Date(Date.UTC(year, 11, 25)),
    prizes: ['PlayStation 5 + GTA 6', '4 x GTA 6'],
    slug: 'christmas',
    referralTickets: true,
  };
}

export default async function RafflesAdmin({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const rows = await listRaffles();
  const christmas = rows.find((r) => r.slug === 'christmas' && r.status !== 'drawn') ?? null;
  const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <span className="kicker">Moderation</span>
        <h1 className="admin__title">Raffles</h1>
        <p className="meta">Draft → open (seed fingerprint published) → closed (tickets frozen, automatic at the end date) → drawn live on stream.</p>
      </div>
      <Flash {...flash} />
      {christmas ? (
        <section className="card row" style={{ justifyContent: 'space-between', gap: 12 }}>
          <div className="stack" style={{ gap: 4 }}>
            <strong>🎄 Christmas raffle</strong>
            <span className="meta">
              {christmas.name} · {christmas.status} · until {fmt(christmas.endsAt)} · public page <Link href="/christmas">/christmas</Link>
            </span>
          </div>
          <Link className="btn btn--primary" href={`/admin/raffles/${christmas.id}`}>
            Manage Christmas raffle
          </Link>
        </section>
      ) : (
        <section className="card stack">
          <strong>🎄 Set up the Christmas raffle</strong>
          <p className="meta" style={{ margin: 0 }}>
            Filled in from the announcement: 1 × PS5 + GTA 6 and 4 × GTA 6, $1,000 weighted wager per ticket, referrals on, ending 25 December. It
            gets the /christmas page with the animated background. Check it, press Create, then open it from the next page when you&apos;re ready.
          </p>
          <RaffleForm preset={christmasPreset()} />
        </section>
      )}
      <section className="card stack">
        <strong>New raffle</strong>
        <RaffleForm />
      </section>
      <section className="card">
        <strong>History</strong>
        {rows.length === 0 ? <p className="meta">No raffles yet.</p> : null}
        {rows.map((r) => (
          <div key={r.id} className="admin-row">
            <div className="admin-row__body">
              <Link href={`/admin/raffles/${r.id}`} style={{ fontWeight: 500 }}>
                {r.name}
              </Link>
              <div className="meta">
                {fmt(r.startsAt)} – {fmt(r.endsAt)} · {formatUsd(r.usdPerTicket)}/ticket · {r.prizes.length} prize{r.prizes.length === 1 ? '' : 's'}
                {r.slug ? ` · /${r.slug}` : ''}
              </div>
            </div>
            <span className={TAG[r.status] ?? 'tag tag--neutral'}>{r.status}</span>
            <form action={deleteRaffle}>
              <input type="hidden" name="id" value={r.id} />
              <ConfirmSubmit
                className="btn btn--danger"
                message={`Delete “${r.name}”?${r.status === 'drawn' ? ' Its winners go too, and any unpaid prizes disappear from Payouts.' : ''} This can't be undone.`}
              >
                Delete
              </ConfirmSubmit>
            </form>
          </div>
        ))}
      </section>
    </div>
  );
}
