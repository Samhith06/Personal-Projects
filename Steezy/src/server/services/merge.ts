/**
 * Merging two accounts that belong to one person.
 *
 * Discord and Telegram are separate logins, so someone who signs in with one
 * and later with the other gets two accounts (e.g. a Telegram one holding the
 * approved Roobet link and a Discord one holding Kick). Staff merge them: the
 * logins, Kick, Roobet link and everything recorded against the removed account
 * move onto the kept one, then the removed account is deleted.
 */
import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { roobetLinks, users, type User } from '@/server/db/schema';
import { roleForDiscordId, roleForTelegramId } from '@/server/auth/session';
import { displayName } from '@/lib/identity';

export type MergeResult = { ok: true; name: string } | { ok: false; error: string };

const LINK_RANK: Record<string, number> = { approved: 3, pending: 2, rejected: 1 };

/** Move everything from `dropId` onto `keepId` and delete `dropId`. All or nothing. */
export async function mergeMembers(keepId: string, dropId: string): Promise<MergeResult> {
  if (keepId === dropId) return { ok: false, error: 'Pick two different accounts.' };

  return db.transaction(async (tx) => {
    // Lock both rows so a login in the middle can't write to the one being removed.
    const both = await tx.select().from(users).where(sql`${users.id} in (${keepId}, ${dropId})`).for('update');
    const keep = both.find((u) => u.id === keepId);
    const drop = both.find((u) => u.id === dropId);
    if (!keep || !drop) return { ok: false, error: 'One of those accounts no longer exists.' };

    if (keep.discordId && drop.discordId) return { ok: false, error: 'Both accounts have their own Discord, so they can’t be one account.' };
    if (keep.telegramId && drop.telegramId) return { ok: false, error: 'Both accounts have their own Telegram, so they can’t be one account.' };

    const links = await tx.select().from(roobetLinks).where(sql`${roobetLinks.userId} in (${keepId}, ${dropId})`);
    const keepLink = links.find((l) => l.userId === keepId);
    const dropLink = links.find((l) => l.userId === dropId);
    if (
      keepLink?.status === 'approved' &&
      dropLink?.status === 'approved' &&
      keepLink.roobetUid &&
      dropLink.roobetUid &&
      keepLink.roobetUid !== dropLink.roobetUid
    ) {
      return { ok: false, error: 'Both accounts have a different approved Roobet account. Unlock one first.' };
    }

    /* ---------------------------------------------------------- Roobet link */
    // The stronger claim wins (approved > pending > rejected); a tie keeps the kept account's.
    if (dropLink && (!keepLink || LINK_RANK[dropLink.status] > LINK_RANK[keepLink.status])) {
      if (keepLink) await tx.delete(roobetLinks).where(eq(roobetLinks.userId, keepId));
      await tx.update(roobetLinks).set({ userId: keepId, updatedAt: new Date() }).where(eq(roobetLinks.userId, dropId));
    } else if (dropLink) {
      await tx.delete(roobetLinks).where(eq(roobetLinks.userId, dropId));
    }

    /* -------------------------------------------------------- Rows with keys */
    const K = keepId;
    const D = dropId;
    // Watch time per stream: if both accounts have the same stream, keep the larger figure.
    await tx.execute(sql`update watch_time k set minutes = greatest(k.minutes, d.minutes), messages = greatest(k.messages, d.messages)
      from watch_time d where k.user_id = ${K} and d.user_id = ${D} and d.session_id = k.session_id`);
    await tx.execute(sql`update watch_time d set user_id = ${K} where d.user_id = ${D}
      and not exists (select 1 from watch_time k where k.user_id = ${K} and k.session_id = d.session_id)`);
    await tx.execute(sql`delete from watch_time where user_id = ${D}`);

    await tx.execute(sql`update user_badges d set user_id = ${K} where d.user_id = ${D}
      and not exists (select 1 from user_badges k where k.user_id = ${K} and k.badge_id = d.badge_id)`);
    await tx.execute(sql`delete from user_badges where user_id = ${D}`);

    // Milestone claims: one per milestone. A paid claim beats an unpaid one.
    await tx.execute(sql`delete from milestone_claims k using milestone_claims d
      where k.user_id = ${K} and d.user_id = ${D} and d.milestone_id = k.milestone_id and d.status = 'paid' and k.status <> 'paid'`);
    await tx.execute(sql`update milestone_claims d set user_id = ${K} where d.user_id = ${D}
      and not exists (select 1 from milestone_claims k where k.user_id = ${K} and k.milestone_id = d.milestone_id)`);
    await tx.execute(sql`delete from milestone_claims where user_id = ${D}`);

    await tx.execute(sql`update giveaway_entries d set user_id = ${K} where d.user_id = ${D}
      and not exists (select 1 from giveaway_entries k where k.user_id = ${K} and k.giveaway_id = d.giveaway_id)`);
    await tx.execute(sql`delete from giveaway_entries where user_id = ${D}`);

    await tx.execute(sql`update raffle_ticket_grants d set user_id = ${K} where d.user_id = ${D}
      and (d.giveaway_id is null or not exists (select 1 from raffle_ticket_grants k where k.user_id = ${K} and k.giveaway_id = d.giveaway_id))`);
    await tx.execute(sql`delete from raffle_ticket_grants where user_id = ${D}`);

    // Frozen raffle ticket counts: add the two together.
    await tx.execute(sql`update raffle_tickets k set tickets = k.tickets + d.tickets, wagered = k.wagered + d.wagered,
        wager_tickets = k.wager_tickets + d.wager_tickets, referral_tickets = k.referral_tickets + d.referral_tickets,
        stream_tickets = k.stream_tickets + d.stream_tickets, manual_tickets = k.manual_tickets + d.manual_tickets
      from raffle_tickets d where k.user_id = ${K} and d.user_id = ${D} and d.raffle_id = k.raffle_id`);
    await tx.execute(sql`update raffle_tickets d set user_id = ${K} where d.user_id = ${D}
      and not exists (select 1 from raffle_tickets k where k.user_id = ${K} and k.raffle_id = d.raffle_id)`);
    await tx.execute(sql`delete from raffle_tickets where user_id = ${D}`);

    await tx.execute(sql`update user_fingerprints d set user_id = ${K} where d.user_id = ${D}
      and not exists (select 1 from user_fingerprints k where k.user_id = ${K} and k.kind = d.kind and k.hash = d.hash)`);
    await tx.execute(sql`delete from user_fingerprints where user_id = ${D}`);

    /* ------------------------------------------------------ Plain references */
    for (const [table, column] of [
      ['kick_verifications', 'user_id'],
      ['leaderboard_results', 'user_id'],
      ['raffle_winners', 'user_id'],
      ['giveaway_winners', 'user_id'],
      ['bonus_hunts', 'gtb_winner_user_id'],
      ['roobet_links', 'reviewed_by'],
      ['milestone_claims', 'paid_by'],
      ['raffle_ticket_grants', 'created_by'],
      ['wager_boosts', 'created_by'],
      ['wager_boost_schedules', 'created_by'],
      ['abuse_flags', 'user_id'],
      ['abuse_flags', 'related_user_id'],
      ['abuse_flags', 'reviewed_by'],
      ['audit_log', 'actor_id'],
      ['users', 'referrer_id'],
    ] as const) {
      await tx.execute(sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = ${K} where ${sql.identifier(column)} = ${D}`);
    }
    // A "shared IP" flag between the two halves of one person means nothing now.
    await tx.execute(sql`delete from abuse_flags where user_id = ${K} and related_user_id = ${K}`);

    /* ------------------------------------------------------------- Identity */
    // Unique columns have to leave the removed account before the kept one takes them.
    await tx
      .update(users)
      .set({ discordId: null, telegramId: null, kickUserId: null, referralCode: null })
      .where(eq(users.id, dropId));

    const discordId = keep.discordId ?? drop.discordId;
    const telegramId = keep.telegramId ?? drop.telegramId;
    const fromDiscord = keep.discordId ? keep : drop.discordId ? drop : null;
    const fromTelegram = keep.telegramId ? keep : drop.telegramId ? drop : null;
    const fromKick = keep.kickUserId ? keep : drop.kickUserId ? drop : null;
    const earlier = (a: Date | null, b: Date | null) => (a && b ? (a < b ? a : b) : (a ?? b));
    const later = (a: Date, b: Date) => (a > b ? a : b);
    const notes = [keep.staffNotes, drop.staffNotes].filter(Boolean).join('\n');
    // Whoever referred either half refers the merged account — unless that was the other half.
    const referrerId = [keep.referrerId, drop.referrerId].find((r) => r && r !== keepId && r !== dropId) ?? null;

    await tx
      .update(users)
      .set({
        discordId,
        discordUsername: fromDiscord?.discordUsername ?? null,
        discordGlobalName: fromDiscord?.discordGlobalName ?? null,
        discordAvatar: fromDiscord?.discordAvatar ?? null,
        telegramId,
        telegramUsername: fromTelegram?.telegramUsername ?? null,
        telegramName: fromTelegram?.telegramName ?? null,
        telegramPhotoUrl: fromTelegram?.telegramPhotoUrl ?? null,
        telegramLinkedAt: fromTelegram ? earlier(keep.telegramLinkedAt, drop.telegramLinkedAt) : null,
        kickUserId: fromKick?.kickUserId ?? null,
        kickUsername: fromKick?.kickUsername ?? null,
        kickLinkMethod: fromKick?.kickLinkMethod ?? null,
        kickLinkedAt: fromKick?.kickLinkedAt ?? null,
        // Discord decides the role when there is one, as at login.
        role: discordId ? roleForDiscordId(discordId) : telegramId ? roleForTelegramId(telegramId) : keep.role,
        ageConfirmedAt: keep.ageConfirmedAt ?? drop.ageConfirmedAt,
        tosVersion: keep.tosVersion ?? drop.tosVersion,
        tosAcceptedAt: keep.tosAcceptedAt ?? drop.tosAcceptedAt,
        blockedFromRewards: keep.blockedFromRewards || drop.blockedFromRewards,
        staffNotes: notes || null,
        referredBy: keep.referredBy ?? drop.referredBy,
        referrerId,
        referredAt: !referrerId ? null : referrerId === keep.referrerId ? keep.referredAt : drop.referredAt,
        referralCode: keep.referralCode ?? drop.referralCode,
        createdAt: earlier(keep.createdAt, drop.createdAt) ?? keep.createdAt,
        lastSeenAt: later(keep.lastSeenAt, drop.lastSeenAt),
        updatedAt: new Date(),
      })
      .where(eq(users.id, keepId));

    await tx.delete(users).where(eq(users.id, dropId));

    const [merged] = await tx.select().from(users).where(eq(users.id, keepId)).limit(1);
    return { ok: true, name: displayName(merged as User) };
  });
}

export type DuplicatePair = {
  keep: PairSide;
  drop: PairSide;
  reason: string;
};
type PairSide = { id: string; name: string; login: string; roobet: string | null; roobetStatus: string | null; kick: string | null };

/**
 * Accounts that look like one person in two halves: one signed in only with
 * Discord, the other only with Telegram, and they claimed the same Roobet
 * username or logged in from the same IP. Staff decide; nothing merges itself.
 * The side holding the stronger Roobet link (then the older account) is kept.
 */
export async function findDuplicatePairs(limit = 50): Promise<DuplicatePair[]> {
  const res = await db.execute(sql`
    with people as (
      select u.id, u.discord_id, u.discord_username, u.discord_global_name, u.telegram_id, u.telegram_username, u.telegram_name,
        u.kick_username, u.created_at, l.requested_username as roobet, l.status as roobet_status,
        case l.status when 'approved' then 3 when 'pending' then 2 when 'rejected' then 1 else 0 end as link_rank
      from users u left join roobet_links l on l.user_id = u.id
    ),
    pairs as (
      select a.id as a_id, b.id as b_id, 'Same Roobet username' as reason
      from people a join people b on a.id < b.id and lower(a.roobet) = lower(b.roobet)
      where (a.discord_id is null) <> (b.discord_id is null) and (a.telegram_id is null) <> (b.telegram_id is null)
      union
      select a.id, b.id, 'Logged in from the same IP'
      from people a join people b on a.id < b.id
      where (a.discord_id is null) <> (b.discord_id is null) and (a.telegram_id is null) <> (b.telegram_id is null)
        and exists (select 1 from user_fingerprints fa join user_fingerprints fb on fa.kind = fb.kind and fa.hash = fb.hash
                    where fa.user_id = a.id and fb.user_id = b.id)
    )
    select distinct on (p.a_id, p.b_id) p.reason, row_to_json(a) as a, row_to_json(b) as b
    from pairs p join people a on a.id = p.a_id join people b on b.id = p.b_id
    order by p.a_id, p.b_id, (p.reason = 'Same Roobet username') desc
    limit ${limit}
  `);

  type Person = {
    id: string;
    discord_id: string | null;
    discord_username: string | null;
    discord_global_name: string | null;
    telegram_id: string | null;
    telegram_username: string | null;
    telegram_name: string | null;
    kick_username: string | null;
    created_at: string;
    roobet: string | null;
    roobet_status: string | null;
    link_rank: number;
  };
  const side = (p: Person): PairSide => ({
    id: p.id,
    name: p.discord_id
      ? (p.discord_global_name ?? p.discord_username ?? 'Discord member')
      : (p.telegram_name ?? (p.telegram_username ? `@${p.telegram_username}` : 'Telegram member')),
    login: p.discord_id ? `Discord @${p.discord_username}` : `Telegram${p.telegram_username ? ` @${p.telegram_username}` : ''}`,
    roobet: p.roobet,
    roobetStatus: p.roobet_status,
    kick: p.kick_username,
  });

  return (res.rows as { reason: string; a: Person; b: Person }[])
    .map(({ reason, a, b }) => {
      const aFirst = a.link_rank !== b.link_rank ? a.link_rank > b.link_rank : new Date(a.created_at) <= new Date(b.created_at);
      const [k, d] = aFirst ? [a, b] : [b, a];
      return { keep: side(k), drop: side(d), reason };
    })
    // Roobet matches first: they're near certain; a shared IP can be a household.
    .sort((x, y) => Number(y.reason.startsWith('Same')) - Number(x.reason.startsWith('Same')));
}

/** Find one account by Discord username, Telegram @username or Kick name (for the manual merge form). */
export async function findMemberByLogin(name: string): Promise<{ id: string } | { error: string }> {
  const n = name.trim().replace(/^@/, '').toLowerCase();
  if (!n) return { error: 'Type a Discord, Telegram or Kick name.' };
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(
      sql`lower(coalesce(${users.discordUsername}, '')) = ${n} or lower(coalesce(${users.telegramUsername}, '')) = ${n}
        or lower(coalesce(${users.kickUsername}, '')) = ${n}`,
    )
    .limit(2);
  if (rows.length === 0) return { error: `No account has the login “${name.trim()}”.` };
  if (rows.length > 1) return { error: `More than one account matches “${name.trim()}”. Use the Discord username.` };
  return rows[0];
}
