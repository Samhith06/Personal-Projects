/**
 * What the chat bot says back to a giveaway `!join` that didn't get the viewer in.
 * A successful entry stays silent (the overlay shows it), so chat isn't flooded.
 */
export type JoinOutcome =
  | { result: 'entered' | 'already' | 'closed' | 'not_linked' }
  | { result: 'ineligible'; problems?: string[] }
  | { result: 'not_open_yet'; opensAt: Date | null };

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Reply text without the @mention, or null when nothing should be said. */
export function joinReply(outcomes: JoinOutcome[], linkUrl: string, keyword: string, now = new Date()): string | null {
  if (!outcomes.length || outcomes.some((o) => o.result === 'entered')) return null;

  if (outcomes.some((o) => o.result === 'not_linked')) {
    return `you’re not in yet — link your Kick account at ${linkUrl} then type ${keyword} again.`;
  }

  const ineligible = outcomes.find((o) => o.result === 'ineligible');
  if (ineligible && ineligible.result === 'ineligible') {
    const problems = [...new Set(ineligible.problems ?? [])].map(lowerFirst);
    return problems.length ? `you can’t enter this giveaway yet: ${problems.join(', ')}.` : 'you can’t enter this giveaway yet.';
  }

  if (outcomes.some((o) => o.result === 'already')) return 'you’re already in ✅';

  const upcoming = outcomes.find((o) => o.result === 'not_open_yet');
  if (upcoming && upcoming.result === 'not_open_yet') {
    if (!upcoming.opensAt) return `entries aren’t open yet — type ${keyword} once they open.`;
    const minutes = Math.max(1, Math.ceil((upcoming.opensAt.getTime() - now.getTime()) / 60_000));
    return `entries open in ${minutes} min — type ${keyword} then.`;
  }

  return 'entries for this giveaway are closed.';
}
