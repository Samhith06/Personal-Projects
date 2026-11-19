const CASH = /^\$?\s*\d[\d,]*(?:\.\d+)?$/;

/**
 * Raffle prizes as staff type them, 1st first, one per line: a dollar amount
 * ("500") or an item ("PlayStation 5"). "4 x GTA 6" fills four places. A single
 * line of numbers can still be comma-separated ("500, 250, 100").
 */
export function parsePrizes(text: string) {
  let lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 1 && lines[0].split(',').every((t) => CASH.test(t.trim()))) {
    lines = lines[0]
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  const prizes: number[] = [];
  const labels: string[] = [];
  for (const line of lines) {
    const many = line.match(/^(\d{1,2})\s*[x×]\s+(.+)$/i);
    const [times, item] = many ? [Number(many[1]), many[2].trim()] : [1, line];
    for (let i = 0; i < times; i++) {
      if (CASH.test(item)) {
        prizes.push(Number(item.replace(/[$,\s]/g, '')));
        labels.push('');
      } else {
        prizes.push(0);
        labels.push(item.slice(0, 60));
      }
    }
  }
  return { prizes, labels };
}

/** The textarea text for a saved raffle: consecutive identical items fold back into "4 x GTA 6". */
export function formatPrizes(prizes: number[], labels: string[]) {
  const items = prizes.map((p, i) => labels[i]?.trim() || String(p));
  const out: string[] = [];
  for (let i = 0; i < items.length; ) {
    let j = i;
    while (j < items.length && items[j] === items[i]) j++;
    const n = j - i;
    out.push(n > 1 && !CASH.test(items[i]) ? `${n} x ${items[i]}` : Array(n).fill(items[i]).join('\n'));
    i = j;
  }
  return out.join('\n');
}
