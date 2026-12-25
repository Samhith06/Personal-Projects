'use client';

import { useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { placeLabel, usd } from '@/lib/format';

/**
 * The prize for each finishing place, edited as a table. Submits the same
 * comma-separated `prizeLadder` the board has always stored.
 */
export function PayoutTable({ name, initial }: { name: string; initial: number[] }) {
  const [prizes, setPrizes] = useState<string[]>(initial.length ? initial.map(String) : ['']);

  const amounts = prizes.map((p) => Math.round(Number(p.replace(/[,$\s]/g, ''))) || 0);
  const total = amounts.reduce((sum, n) => sum + n, 0);
  const set = (i: number, value: string) => setPrizes((all) => all.map((p, j) => (j === i ? value : p)));

  return (
    <div className="adm-payouts">
      <input type="hidden" name={name} value={amounts.filter((n) => n > 0).join(',')} />
      <table className="adm-payouts__table">
        <thead>
          <tr>
            <th>Place</th>
            <th>Payout</th>
            <th>Share</th>
            <th>
              <span className="sr-only">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {prizes.map((prize, i) => (
            <tr key={i}>
              <td>
                <span className={`adm-place ${i < 3 ? `adm-place--${i + 1}` : ''}`}>{placeLabel(i + 1)}</span>
              </td>
              <td>
                <label className="adm-payouts__amount">
                  <span aria-hidden>$</span>
                  <input
                    className="input"
                    inputMode="numeric"
                    value={prize}
                    onChange={(e) => set(i, e.target.value)}
                    placeholder="0"
                    aria-label={`Payout for ${placeLabel(i + 1)} place`}
                  />
                </label>
              </td>
              <td className="tabular adm-payouts__share">{total ? `${((amounts[i] / total) * 100).toFixed(1)}%` : '—'}</td>
              <td className="adm-payouts__remove">
                {prizes.length > 1 ? (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setPrizes((all) => all.filter((_, j) => j !== i))}
                    aria-label={`Remove ${placeLabel(i + 1)} place`}
                  >
                    <Icon name="close" />
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPrizes((all) => [...all, ''])}>
                Add place
              </button>
            </td>
            <td colSpan={3} className="adm-payouts__total">
              Prize pool <b className="tabular">{usd(total)}</b> across {amounts.filter((n) => n > 0).length} places
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
