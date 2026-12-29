'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireRole } from '@/server/auth/session';
import { audit } from '@/server/services/audit';
import { getEventSettings, saveEventSettings } from '@/server/services/monthly-events';

const PATH = '/admin/events';

const event = (name: string) =>
  z.object({
    on: z.boolean(),
    prize: z.coerce.number(`${name}: the prize must be a number`).min(0, `${name}: the prize can’t be negative`).max(1_000_000, `${name}: that prize is too big`),
    minBet: z.coerce.number(`${name}: the minimum bet must be a number`).min(0, `${name}: the minimum bet can’t be negative`).max(10_000, `${name}: that minimum bet is too big`),
  });
const form = z.object({ multi: event('Biggest multi'), win: event('Biggest win'), startsOn: z.iso.date('Pick the day the events start') });

/** Admin > Monthly events: switch each event on or off, and set its prize and minimum bet, and the first day that counts. */
export async function saveMonthlyEvents(fd: FormData): Promise<void> {
  const staff = await requireRole('admin');
  const read = (key: string) => ({
    on: fd.get(`${key}On`) === 'on',
    prize: String(fd.get(`${key}Prize`) ?? '').trim() || '0',
    minBet: String(fd.get(`${key}MinBet`) ?? '').trim() || '0',
  });
  const parsed = form.safeParse({ multi: read('multi'), win: read('win'), startsOn: String(fd.get('startsOn') ?? '') });
  if (!parsed.success) redirect(`${PATH}?${new URLSearchParams({ error: parsed.error.issues[0].message })}`);

  const before = await getEventSettings();
  await saveEventSettings(parsed.data);
  await audit(staff.id, 'events.settings', 'settings', 'monthly_events', before, parsed.data);
  // The menu link depends on these, so refresh every page.
  revalidatePath('/', 'layout');
  redirect(`${PATH}?${new URLSearchParams({ ok: 'Saved.' })}`);
}
