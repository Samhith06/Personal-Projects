/** The casinos a leaderboard can be for. Safe to import anywhere (no secrets). */
export const LEADERBOARD_SITES = ['roobet', 'packdraw'] as const;

export type LeaderboardSite = (typeof LEADERBOARD_SITES)[number];

export const SITE_NAMES: Record<LeaderboardSite, string> = { roobet: 'Roobet', packdraw: 'Packdraw' };

/** Anything unknown (a mistyped `?site=`, an old row) counts as Roobet. */
export const toSite = (value: unknown): LeaderboardSite => (value === 'packdraw' ? 'packdraw' : 'roobet');

export const siteName = (value: unknown) => SITE_NAMES[toSite(value)];
