'use server';

/**
 * Admin server actions. Every one re-checks the staff role and writes the
 * audit log; hiding a button in the UI is never the security boundary.
 *
 *   mod    Roobet approvals/rejections, marking payouts paid
 *   admin  + leaderboards, milestone tiers, merging accounts, unlinking Kick/Telegram
 *   owner  + unlocking an approved Roobet username
 */
import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/server/db';
import { leaderboardResults, leaderboards, milestoneClaims, milestones, roobetLinks, users } from '@/server/db/schema';
import { requireRole } from '@/server/auth/session';
import { findRoobetCandidate } from '@/server/services/admin';
import { audit } from '@/server/services/audit';
import { findMemberByLogin, mergeMembers } from '@/server/services/merge';
import { unlinkKick, unlinkTelegram } from '@/server/services/unlink';
import { freezeLeaderboard, getLeaderboard } from '@/server/services/leaderboards';
import { syncPackdrawBoard } from '@/server/packdraw/sync';
import { LEADERBOARD_SITES } from '@/lib/leaderboard-sites';
import { postStandings } from '@/server/services/leaderboard-announce';

function back(path: string, params: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams(params)}`);
}
const str = (fd: FormData, key: string) => String(fd.get(key) ?? '').trim();

/* ----------------------------------------------------------- Roobet approvals */

export async function approveRoobet(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const userId = str(fd, 'userId');
  const [link] = await db.select().from(roobetLinks).where(eq(roobetLinks.userId, userId)).limit(1);
  if (!link || link.status !== 'pending') back('/admin/approvals', { error: 'That request is no longer pending.' });

  const candidate = await findRoobetCandidate(link!.requestedUsername, userId);
  if (candidate?.takenBy) back('/admin/approvals', { error: 'That Roobet account is already approved for another member.' });

  const now = new Date();
  await db
    .update(roobetLinks)
    // Found: store Roobet's own spelling and id. Not found (staff vouch for it): the sync fills in the id once Roobet lists the name.
    .set({
      status: 'approved',
      roobetUid: candidate?.uid ?? null,
      requestedUsername: candidate?.username ?? link!.requestedUsername,
      rejectReason: null,
      reviewedBy: staff.id,
      reviewedAt: now,
      updatedAt: now,
    })
    .where(eq(roobetLinks.userId, userId));
  await audit(staff.id, 'roobet.approve', 'user', userId, { status: link!.status }, { username: link!.requestedUsername, uid: candidate?.uid ?? null });
  back('/admin/approvals', {
    ok: candidate
      ? `Approved ${link!.requestedUsername}.`
      : `Approved ${link!.requestedUsername}. Their wagers count once Roobet lists the name under STZY.`,
  });
}

export async function rejectRoobet(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const userId = str(fd, 'userId');
  const reason = str(fd, 'reason') || 'That username isn’t signed up under code STZY.';
  const now = new Date();
  const updated = await db
    .update(roobetLinks)
    .set({ status: 'rejected', rejectReason: reason.slice(0, 300), reviewedBy: staff.id, reviewedAt: now, updatedAt: now })
    .where(and(eq(roobetLinks.userId, userId), eq(roobetLinks.status, 'pending')))
    .returning({ username: roobetLinks.requestedUsername });
  if (!updated.length) back('/admin/approvals', { error: 'That request is no longer pending.' });
  await audit(staff.id, 'roobet.reject', 'user', userId, null, { username: updated[0].username, reason });
  back('/admin/approvals', { ok: `Rejected ${updated[0].username}.` });
}

/** Owner only: release an approved username so the member can submit a new one. */
export async function unlockRoobet(fd: FormData): Promise<void> {
  const staff = await requireRole('owner');
  const userId = str(fd, 'userId');
  const now = new Date();
  const updated = await db
    .update(roobetLinks)
    .set({ status: 'rejected', roobetUid: null, rejectReason: 'Unlocked by an admin — submit your username again.', reviewedBy: staff.id, reviewedAt: now, updatedAt: now })
    .where(and(eq(roobetLinks.userId, userId), eq(roobetLinks.status, 'approved')))
    .returning({ username: roobetLinks.requestedUsername });
  if (!updated.length) back('/admin/approvals', { error: 'That username isn’t approved.' });
  await audit(staff.id, 'roobet.unlock', 'user', userId, null, { username: updated[0].username });
  back('/admin/approvals', { ok: `Unlocked ${updated[0].username}.` });
}

/* -------------------------------------------------------------------- Payouts */

export async function markMilestonePaid(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const id = str(fd, 'claimId');
  const updated = await db
    .update(milestoneClaims)
    .set({ status: 'paid', paidAt: new Date(), paidBy: staff.id })
    .where(and(eq(milestoneClaims.id, id), eq(milestoneClaims.status, 'claimed')))
    .returning({ id: milestoneClaims.id });
  if (updated.length) await audit(staff.id, 'milestone.paid', 'milestone_claim', id);
  back('/admin/payouts', { ok: 'Marked paid.' });
}

export async function markPrizePaid(fd: FormData): Promise<void> {
  const staff = await requireRole('mod');
  const leaderboardId = str(fd, 'leaderboardId');
  const rank = Number(str(fd, 'rank'));
  await db
    .update(leaderboardResults)
    .set({ paidAt: new Date() })
    .where(and(eq(leaderboardResults.leaderboardId, leaderboardId), eq(leaderboardResults.rank, rank)));
  await audit(staff.id, 'leaderboard.prize_paid', 'leaderboard', leaderboardId, null, { rank });
  back('/admin/payouts', { ok: 'Marked paid.' });
}

/* -------------------------------------------------------------------- Members */

/** Who referred a member to play under the code. Returns instead of redirecting so the table edits in place. */
export async function setReferredBy(fd: FormData): Promise<{ error?: string }> {
  const staff = await requireRole('admin');
  const userId = str(fd, 'userId');
  const referredBy = str(fd, 'referredBy').replace(/^@/, '').slice(0, 64) || null;
  const [before] = await db.select({ referredBy: users.referredBy }).from(users).where(eq(users.id, userId)).limit(1);
  if (!before) return { error: 'Member not found.' };
  if (before.referredBy === referredBy) return {};
  await db.update(users).set({ referredBy }).where(eq(users.id, userId));
  await audit(staff.id, 'member.referred_by', 'user', userId, before, { referredBy });
  revalidatePath('/admin/members');
  return {};
}

/**
 * Merge two accounts that are one person (signed in once with Discord, once with
 * Telegram). Either by ids (the "possible duplicates" list) or by login names.
 */
export async function mergeAccounts(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  let keepId = str(fd, 'keepId');
  let dropId = str(fd, 'dropId');
  if (!keepId || !dropId) {
    const [keep, drop] = await Promise.all([findMemberByLogin(str(fd, 'keepName')), findMemberByLogin(str(fd, 'dropName'))]);
    if ('error' in keep) back('/admin/members', { error: keep.error });
    if ('error' in drop) back('/admin/members', { error: drop.error });
    keepId = (keep as { id: string }).id;
    dropId = (drop as { id: string }).id;
  }
  const [before] = await db.select().from(users).where(eq(users.id, dropId)).limit(1);
  const result = await mergeMembers(keepId, dropId);
  if (!result.ok) back('/admin/members', { error: result.error });
  await audit(staff.id, 'member.merge', 'user', keepId, before ?? null, { mergedFrom: dropId });
  revalidatePath('/admin/members');
  back('/admin/members', { ok: `Merged into ${(result as { name: string }).name}. They can now log in with either account.` });
}

/** Unlink a member's Kick or Telegram so they can link the right account again. */
export async function unlinkAccount(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const userId = str(fd, 'userId');
  const provider = str(fd, 'provider');
  // Back to the same search, filters and page of the list.
  const view = new URLSearchParams(str(fd, 'view'));
  const done = (result: Record<string, string>): never =>
    back('/admin/members', { ...Object.fromEntries(['q', 'filter', 'sort', 'page'].flatMap((k) => (view.get(k) ? [[k, view.get(k)!]] : []))), ...result });

  if (!z.uuid().safeParse(userId).success || (provider !== 'kick' && provider !== 'telegram')) return done({ error: 'Member not found.' });
  const result = provider === 'kick' ? await unlinkKick(userId) : await unlinkTelegram(userId);
  if (!result.ok) return done({ error: result.error });
  await audit(staff.id, `member.unlink_${provider}`, 'user', userId, result.before, { unlinked: result.account });
  revalidatePath('/admin/members');
  return done({
    ok: `Unlinked ${provider === 'kick' ? 'Kick' : 'Telegram'} ${result.account} from ${result.name}. They can link again from their profile.`,
  });
}

/* --------------------------------------------------------------- Leaderboards */

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must be YYYY-MM-DD');
const boardForm = z
  .object({
    name: z.string().trim().min(1, 'Give the board a name').max(80),
    site: z.enum(LEADERBOARD_SITES),
    startDay: isoDay,
    endDay: isoDay,
    metric: z.enum(['wagered', 'weighted']),
    minWager: z.coerce.number().min(0),
    prizes: z
      .string()
      .transform((s) => s.split(/[\s,]+/).filter(Boolean).map(Number))
      .refine((a) => a.every((n) => Number.isFinite(n) && n >= 0), 'Prizes must be numbers, e.g. 1200, 700, 400'),
  })
  .refine((v) => v.endDay >= v.startDay, 'The end date is before the start date');

/** Pull a Packdraw board's wagers now rather than at the next sync. Returns what went wrong, or null. */
async function pullPackdraw(board: { id: string; site: string; startsAt: Date; endsAt: Date }): Promise<string | null> {
  if (board.site !== 'packdraw') return null;
  try {
    await syncPackdrawBoard(board);
    return null;
  } catch (error) {
    console.warn('[packdraw] pull failed', error);
    return 'the Packdraw wagers couldn’t be loaded. Check PACKDRAW_API_KEY; it retries every few minutes.';
  }
}

export async function saveLeaderboard(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const id = str(fd, 'id');
  const parsed = boardForm.safeParse({
    name: str(fd, 'name'),
    site: str(fd, 'site') || 'roobet',
    startDay: str(fd, 'startDay'),
    endDay: str(fd, 'endDay'),
    metric: str(fd, 'metric') || 'weighted',
    minWager: str(fd, 'minWager') || '0',
    prizes: str(fd, 'prizes'),
  });
  const path = id ? `/admin/leaderboards/${id}` : '/admin/leaderboards';
  if (!parsed.success) back(path, { error: parsed.error.issues[0].message });
  const v = parsed.data!;

  const values = {
    name: v.name,
    site: v.site,
    // Windows cover whole UTC days.
    startsAt: new Date(`${v.startDay}T00:00:00.000Z`),
    endsAt: new Date(`${v.endDay}T23:59:59.999Z`),
    // Packdraw only reports raw wagers.
    metric: v.site === 'packdraw' ? 'wagered' : v.metric,
    minWager: v.minWager,
    prizes: v.prizes,
  };

  if (id) {
    const before = await getLeaderboard(id);
    if (!before) back('/admin/leaderboards', { error: 'Leaderboard not found.' });
    if (before!.status === 'frozen' || before!.status === 'published') back(path, { error: 'A frozen board can’t be edited.' });
    await db.update(leaderboards).set(values).where(eq(leaderboards.id, id));
    await audit(staff.id, 'leaderboard.update', 'leaderboard', id, before, values);
    const failed = await pullPackdraw({ id, ...values });
    back(path, failed ? { error: `Saved, but ${failed}` } : { ok: 'Saved.' });
  }

  const [created] = await db.insert(leaderboards).values(values).returning({ id: leaderboards.id });
  await audit(staff.id, 'leaderboard.create', 'leaderboard', created.id, null, values);
  const failed = await pullPackdraw({ id: created.id, ...values });
  back(`/admin/leaderboards/${created.id}`, failed ? { error: `Created as a draft, but ${failed}` } : { ok: 'Created as a draft. Set it live when ready.' });
}

export async function setLeaderboardStatus(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const id = str(fd, 'id');
  const to = str(fd, 'status');
  const path = `/admin/leaderboards/${id}`;
  const board = await getLeaderboard(id);
  if (!board) back('/admin/leaderboards', { error: 'Leaderboard not found.' });

  if (to === 'frozen') {
    // Final standings never move, so don't lock in old numbers.
    if (board!.status === 'live' || board!.status === 'draft') {
      const failed = await pullPackdraw(board!);
      if (failed) back(path, { error: `Not frozen: ${failed}` });
    }
    await freezeLeaderboard(id, staff.id);
    back(path, { ok: 'Frozen. Final standings are locked in.' });
  }

  const allowed: Record<string, string[]> = { draft: ['live'], live: ['draft'], frozen: ['published'] };
  if (!allowed[board!.status]?.includes(to)) back(path, { error: `Can’t go from ${board!.status} to ${to}.` });
  await db.update(leaderboards).set({ status: to }).where(eq(leaderboards.id, id));
  await audit(staff.id, 'leaderboard.status', 'leaderboard', id, { status: board!.status }, { status: to });
  back(path, { ok: `Status: ${to}.` });
}

/** Post the live board's standings to the Discord #leaderboard webhook right now. */
export async function postStandingsNow(): Promise<void> {
  const staff = await requireRole('admin');
  const posted = await postStandings().catch(() => null);
  if (posted === null) back('/admin/leaderboards', { error: 'Discord didn’t accept the post. Check the webhook URL.' });
  if (!posted) back('/admin/leaderboards', { error: 'Nothing to post: no webhook set, no live board, or no wagers yet.' });
  await audit(staff.id, 'leaderboard.discord_post', 'leaderboard', null);
  back('/admin/leaderboards', { ok: 'Standings posted to Discord.' });
}

/** Delete a leaderboard and its frozen results. Admin only; kept in the audit log. */
export async function deleteLeaderboard(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const id = str(fd, 'id');
  const board = await getLeaderboard(id);
  if (!board) back('/admin/leaderboards', { error: 'Leaderboard not found.' });
  await db.delete(leaderboards).where(eq(leaderboards.id, id));
  await audit(staff.id, 'leaderboard.delete', 'leaderboard', id, board, null);
  back('/admin/leaderboards', { ok: `Deleted “${board!.name}”.` });
}

/* ----------------------------------------------------------------- Milestones */

const milestoneForm = z.object({
  name: z.string().trim().min(1, 'Name is required').max(40),
  threshold: z.coerce.number().positive('Threshold must be above 0'),
  reward: z.coerce.number().min(0),
  active: z.boolean(),
});

export async function saveMilestone(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const id = str(fd, 'id');
  const parsed = milestoneForm.safeParse({
    name: str(fd, 'name'),
    threshold: str(fd, 'threshold'),
    reward: str(fd, 'reward'),
    active: fd.get('active') === 'on',
  });
  if (!parsed.success) back('/admin/milestones', { error: parsed.error.issues[0].message });

  if (id) {
    const [before] = await db.select().from(milestones).where(eq(milestones.id, id)).limit(1);
    await db.update(milestones).set(parsed.data!).where(eq(milestones.id, id));
    await audit(staff.id, 'milestone.update', 'milestone', id, before ?? null, parsed.data);
  } else {
    const [created] = await db.insert(milestones).values(parsed.data!).returning({ id: milestones.id });
    await audit(staff.id, 'milestone.create', 'milestone', created.id, null, parsed.data);
  }
  back('/admin/milestones', { ok: `Saved ${parsed.data!.name}.` });
}
