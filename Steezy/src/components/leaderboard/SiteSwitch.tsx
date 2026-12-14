import Link from 'next/link';
import { LEADERBOARD_SITES, SITE_NAMES, type LeaderboardSite } from '@/lib/leaderboard-sites';

/** The bar that switches /leaderboard between sites. Plain links, so each board has its own URL. */
export function SiteSwitch({ active }: { active: LeaderboardSite }) {
  return (
    <nav className="site-switch" aria-label="Choose a leaderboard">
      {LEADERBOARD_SITES.map((site) => (
        <Link
          key={site}
          href={site === 'roobet' ? '/leaderboard' : `/leaderboard?site=${site}`}
          className={`site-switch__item site-switch__item--${site}`}
          aria-current={site === active ? 'page' : undefined}
          scroll={false}
        >
          {SITE_NAMES[site]}
        </Link>
      ))}
    </nav>
  );
}
