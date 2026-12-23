import type { Metadata } from 'next';
import Link from 'next/link';
import { MEMBER_FILTERS, MEMBER_SORTS, searchMembers, type MemberFilter, type MemberRow, type MemberSort } from '@/server/services/admin';
import { handleFor } from '@/server/services/profiles';
import { MemberFilters } from '@/components/admin/MemberFilters';
import { Flash } from '@/components/admin/Flash';
import { ConfirmSubmit } from '@/components/admin/ConfirmSubmit';
import { mergeAccounts, unlinkAccount } from '@/server/actions/admin';
import { getCurrentUser, hasRole } from '@/server/auth/session';
import { findDuplicatePairs, type DuplicatePair } from '@/server/services/merge';
import { ReferredByField } from '@/components/admin/ReferredByField';
import { formatAgo, formatMinutes, formatUsd } from '@/lib/format';
import { displayName } from '@/lib/identity';

export const metadata: Metadata = { title: 'Members' };

const PAGE = 40;

const FILTER_LABEL: Record<MemberFilter, string> = {
  all: 'All members',
  roobet: 'Roobet linked',
  pending: 'Roobet pending',
  unlinked: 'No Roobet link',
  kick: 'Kick linked',
  staff: 'Staff',
  blocked: 'Blocked',
};

const SORT_LABEL: Record<MemberSort, string> = {
  recent: 'Last seen',
  joined: 'Newest',
  name: 'Name A–Z',
  wager: 'Weighted wager',
  watch: 'Watch time',
};

/** Anything not in the list falls back rather than reaching SQL. */
function pick<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

const shortDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export default async function MembersAdmin({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string; sort?: string; page?: string; ok?: string; error?: string }> }) {
  const params = await searchParams;
  const q = params.q?.trim() ?? '';
  const filter = pick(params.filter, MEMBER_FILTERS, 'all');
  const sort = pick(params.sort, MEMBER_SORTS, 'recent');
  const page = Math.max(1, Number(params.page) || 1);

  const [{ members, total }, duplicates, viewer] = await Promise.all([
    searchMembers({ query: q, filter, sort, limit: PAGE, offset: (page - 1) * PAGE }),
    findDuplicatePairs(),
    getCurrentUser(),
  ]);
  const canUnlink = hasRole(viewer, 'admin');
  const pages = Math.max(1, Math.ceil(total / PAGE));

  /** Every link keeps the search and filters; only the page moves. */
  const viewOf = (p: number) =>
    new URLSearchParams({
      ...(q ? { q } : {}),
      ...(filter !== 'all' ? { filter } : {}),
      ...(sort !== 'recent' ? { sort } : {}),
      page: String(p),
    }).toString();
  const linkTo = (p: number) => `/admin/members?${viewOf(p)}`;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <span className="kicker">
          Data · {total.toLocaleString('en-US')} {filter === 'all' ? 'members' : FILTER_LABEL[filter].toLowerCase()}
        </span>
        <h1 className="admin__title">Members</h1>
        <p className="admin__sub">
          Everyone who has signed in with Discord or Telegram. Search by Discord, Telegram, Kick or Roobet name, or by who referred them. Click
          a name for their public profile.
        </p>
      </div>

      <Flash ok={params.ok} error={params.error} />

      <DuplicatesPanel pairs={duplicates} />

      <MemberFilters
        q={q}
        filter={filter}
        sort={sort}
        filters={MEMBER_FILTERS.map((f) => ({ value: f, label: FILTER_LABEL[f] }))}
        sorts={MEMBER_SORTS.map((s) => ({ value: s, label: SORT_LABEL[s] }))}
      />

      {members.length === 0 ? (
        <div className="emptyq">{q || filter !== 'all' ? 'No members match that.' : 'No members yet — the list fills as people sign in.'}</div>
      ) : (
        <div className="card" style={{ padding: '6px 12px' }}>
          <div className="table-wrap">
            <table className="table" style={{ minWidth: 1220 }}>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Role</th>
                  <th>Kick</th>
                  <th>Telegram</th>
                  <th>Roobet</th>
                  <th>Referred by</th>
                  <th style={{ textAlign: 'right' }}>Weighted wager</th>
                  <th style={{ textAlign: 'right' }}>Watch time</th>
                  <th>Joined</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id} style={m.blocked ? { opacity: 0.6 } : undefined}>
                    <td>
                      <Link className="person-link" href={`/u/${encodeURIComponent(handleFor(m))}`}>
                        {displayName(m)}
                      </Link>
                      {m.discordGlobalName ? <span className="meta"> @{m.discordUsername}</span> : null}
                      {!m.discordUsername ? <span className="meta"> · Telegram{m.telegramUsername ? ` @${m.telegramUsername}` : ''}</span> : null}{' '}
                      {m.blocked ? <span className="tag tag--danger">Blocked</span> : null}
                    </td>
                    <td>
                      <span className={`tag ${m.role === 'member' ? 'tag--neutral' : 'tag--warn'}`}>{m.role}</span>
                    </td>
                    <td className="meta">
                      {m.kickUserId ? (m.kickUsername || m.kickUserId) : '—'}
                      {canUnlink && m.kickUserId ? <UnlinkButton member={m} provider="kick" view={viewOf(page)} /> : null}
                    </td>
                    <td className="meta">
                      {m.telegramId ? (m.telegramUsername ? `@${m.telegramUsername}` : (m.telegramName ?? m.telegramId)) : '—'}
                      {canUnlink && m.telegramId ? (
                        m.discordId ? (
                          <UnlinkButton member={m} provider="telegram" view={viewOf(page)} />
                        ) : (
                          <div style={{ fontSize: 12 }}>Only login</div>
                        )
                      ) : null}
                    </td>
                    <td>
                      {m.roobetStatus ? (
                        <span className={`tag ${m.roobetStatus === 'approved' ? 'tag--accent' : m.roobetStatus === 'pending' ? 'tag--warn' : 'tag--danger'}`}>
                          {m.roobetUsername}
                        </span>
                      ) : (
                        <span className="meta">—</span>
                      )}
                    </td>
                    <td>
                      <ReferredByField key={`${m.id}:${m.referredBy ?? ''}`} userId={m.id} value={m.referredBy} />
                    </td>
                    <td className="num" style={{ textAlign: 'right' }}>
                      {/* Null means no approved Roobet link, which isn't the same as wagering nothing under one. */}
                      {m.weighted === null ? <span className="meta">—</span> : formatUsd(m.weighted)}
                    </td>
                    <td className="num meta" style={{ textAlign: 'right' }}>
                      {m.watchMinutes ? formatMinutes(m.watchMinutes) : '—'}
                    </td>
                    <td className="meta">{shortDate(m.createdAt)}</td>
                    <td className="meta">{formatAgo(m.lastSeenAt)}</td>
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
            <Link className="btn btn--secondary" href={linkTo(page - 1)}>
              ← Previous
            </Link>
          ) : null}
          <span className="meta">
            Page {page} of {pages}
          </span>
          {page < pages ? (
            <Link className="btn btn--secondary" href={linkTo(page + 1)}>
              Next →
            </Link>
          ) : null}
        </div>
      ) : null}

      <p className="meta" style={{ maxWidth: '72ch' }}>
        Roles come from OWNER_DISCORD_IDS, ADMIN_DISCORD_IDS and MOD_DISCORD_IDS and are set again on every login, so nobody can
        grant themselves staff from inside the site. Weighted wager is lifetime, counted only under an approved Roobet link. Referred by is typed by staff — press Enter or click away to save.
        Unlink (admins) frees a Kick or Telegram account so the member can link again from their profile. A Telegram that is someone&apos;s only
        login can&apos;t be unlinked until they link Discord.
      </p>
    </div>
  );
}

function UnlinkButton({ member, provider, view }: { member: MemberRow; provider: 'kick' | 'telegram'; view: string }) {
  const name = displayName(member);
  const message =
    provider === 'kick'
      ? `Unlink Kick account ${member.kickUsername || member.kickUserId} from ${name}? Watch time from that Kick account comes off their profile until it's linked again. They can verify Kick again from their profile.`
      : `Unlink Telegram from ${name}? They log in with Discord from now on, and can link Telegram again from their profile.`;
  return (
    <form action={unlinkAccount}>
      <input type="hidden" name="userId" value={member.id} />
      <input type="hidden" name="provider" value={provider} />
      <input type="hidden" name="view" value={view} />
      <ConfirmSubmit className="btn btn--danger-ghost btn--unlink" message={message}>
        Unlink
      </ConfirmSubmit>
    </form>
  );
}

const ROOBET_TAG: Record<string, string> = { approved: 'tag--accent', pending: 'tag--warn', rejected: 'tag--danger' };

function Side({ side, label }: { side: DuplicatePair['keep']; label: string }) {
  return (
    <div className="stack" style={{ gap: 4, flex: '1 1 220px' }}>
      <span className="meta">{label}</span>
      <strong>{side.name}</strong>
      <span className="meta">{side.login}</span>
      <span className="meta">
        Kick: {side.kick ?? '—'} · Roobet:{' '}
        {side.roobet ? <span className={`tag ${ROOBET_TAG[side.roobetStatus ?? ''] ?? 'tag--neutral'}`}>{side.roobet}</span> : '—'}
      </span>
    </div>
  );
}

/**
 * One person, two accounts: signed in once with Discord and once with Telegram.
 * Merging moves the logins, Kick, Roobet link, watch time, tickets and entries
 * onto one account, so both logins open it from then on.
 */
function DuplicatesPanel({ pairs }: { pairs: DuplicatePair[] }) {
  return (
    <section className="card stack" style={{ gap: 14 }}>
      <div>
        <span className="kicker">Duplicate accounts</span>
        <p className="meta" style={{ maxWidth: '80ch' }}>
          Someone who logs in once with Discord and once with Telegram gets two accounts. Merging joins them: logins, Kick, Roobet link,
          watch time, tickets and giveaway entries move onto one account and the other is deleted. It can&apos;t be undone.
        </p>
      </div>
      {pairs.length === 0 ? (
        <p className="meta">No likely duplicates right now.</p>
      ) : (
        pairs.map((p) => (
          <div key={`${p.keep.id}:${p.drop.id}`} className="row" style={{ gap: 16, alignItems: 'center', borderTop: '1px solid var(--color-line)', paddingTop: 12 }}>
            <Side side={p.keep} label="Keep" />
            <Side side={p.drop} label="Merge in and delete" />
            <span className="tag tag--neutral">{p.reason}</span>
            <form action={mergeAccounts}>
              <input type="hidden" name="keepId" value={p.keep.id} />
              <input type="hidden" name="dropId" value={p.drop.id} />
              <ConfirmSubmit className="btn btn--primary" message={`Merge ${p.drop.name} into ${p.keep.name}? ${p.drop.name} is deleted. This can't be undone.`}>
                Merge
              </ConfirmSubmit>
            </form>
          </div>
        ))
      )}
      <details>
        <summary className="meta" style={{ cursor: 'pointer' }}>
          Merge two accounts by name
        </summary>
        <form action={mergeAccounts} className="row" style={{ gap: 10, alignItems: 'flex-end', marginTop: 10 }}>
          <div className="field" style={{ flex: '1 1 220px' }}>
            <label htmlFor="merge-keep">Keep (Discord, Telegram or Kick name)</label>
            <input id="merge-keep" name="keepName" className="input" required />
          </div>
          <div className="field" style={{ flex: '1 1 220px' }}>
            <label htmlFor="merge-drop">Merge in and delete</label>
            <input id="merge-drop" name="dropName" className="input" required />
          </div>
          <ConfirmSubmit className="btn btn--secondary" message="Merge these two accounts? The second one is deleted. This can't be undone.">
            Merge
          </ConfirmSubmit>
        </form>
      </details>
    </section>
  );
}
