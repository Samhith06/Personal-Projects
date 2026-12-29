import { formatMulti, formatUsd } from './format';

/** Names and number formats for the two Monthly Events, shared by the public and admin pages. */
export const EVENT_INFO = {
  multi: { title: 'Biggest multi', column: 'Multi', format: formatMulti },
  win: { title: 'Biggest win', column: 'Win', format: formatUsd },
} as const;
