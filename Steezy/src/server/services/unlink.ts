/**
 * Staff detaching a login or Kick account from a member, so the member can link
 * the right one again from their profile (Kick login or a `!verify` chat code).
 */
import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { kickVerifications, users } from '@/server/db/schema';
import { roleForDiscordId } from '@/server/auth/session';
import { displayName } from '@/lib/identity';

export type UnlinkResult =
  | { ok: true; name: string; before: Record<string, unknown>; account: string }
  | { ok: false; error: string };

/**
 * Release a member's Kick account. Watch time earned by that Kick account goes
 * with it: it is rebuilt from stored chat for whoever links the account next, so
 * leaving it here would count the same chat for two members. Sessions whose chat
 * is no longer stored can't be rebuilt, so those stay.
 */
export async function unlinkKick(userId: string): Promise<UnlinkResult> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) return { ok: false, error: 'Member not found.' };
    if (!user.kickUserId) return { ok: false, error: `${displayName(user)} has no Kick account linked.` };

    await tx.execute(sql`delete from watch_time w where w.user_id = ${userId}
      and exists (select 1 from chat_activity c where c.session_id = w.session_id and c.kick_user_id = ${user.kickUserId})`);
    // A code asked for before the unlink must not link anything after it.
    await tx
      .update(kickVerifications)
      .set({ status: 'cancelled' })
      .where(and(eq(kickVerifications.userId, userId), eq(kickVerifications.status, 'pending')));
    await tx
      .update(users)
      .set({ kickUserId: null, kickUsername: null, kickLinkMethod: null, kickLinkedAt: null, updatedAt: new Date() })
      .where(eq(users.id, userId));

    return {
      ok: true,
      name: displayName(user),
      account: user.kickUsername || user.kickUserId,
      before: { kickUserId: user.kickUserId, kickUsername: user.kickUsername, kickLinkMethod: user.kickLinkMethod, kickLinkedAt: user.kickLinkedAt },
    };
  });
}

/** Release a member's Telegram. Refused when it's their only login: nobody could open the account again. */
export async function unlinkTelegram(userId: string): Promise<UnlinkResult> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) return { ok: false, error: 'Member not found.' };
    if (!user.telegramId) return { ok: false, error: `${displayName(user)} has no Telegram linked.` };
    if (!user.discordId) {
      return { ok: false, error: `Telegram is the only way ${displayName(user)} can log in. They need to link Discord from their profile first.` };
    }

    await tx
      .update(users)
      .set({
        telegramId: null,
        telegramUsername: null,
        telegramName: null,
        telegramPhotoUrl: null,
        telegramLinkedAt: null,
        // Discord is the login now, so it decides the role, as at login.
        role: roleForDiscordId(user.discordId),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));

    return {
      ok: true,
      name: displayName(user),
      account: user.telegramUsername ? `@${user.telegramUsername}` : (user.telegramName ?? user.telegramId),
      before: { telegramId: user.telegramId, telegramUsername: user.telegramUsername, telegramName: user.telegramName, telegramLinkedAt: user.telegramLinkedAt, role: user.role },
    };
  });
}
