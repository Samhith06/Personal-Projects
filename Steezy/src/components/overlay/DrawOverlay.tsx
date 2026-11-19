'use client';

import { useEffect, useRef, useState } from 'react';
import type { OverlayState } from '@/server/services/overlay';

const POLL_MS = 2000;
/** A draw younger than this plays the reel when the overlay sees it; older ones go straight to the winner card. */
const ANIMATE_WITHIN_MS = 90_000;
/** How long the reel slides before it lands on the winner. */
const REEL_MS = 6000;
/** Pause on the landed reel before the winner card. */
const LANDED_MS = 1400;
/** Height of one reel row, in px (matches .ov-slot__row). */
const ROW_PX = 64;
/** Names that slide past before the winner. */
const ROWS_BEFORE = 34;

function useCountdown(iso: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!iso) return null;
  const s = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/** Winner name size that keeps long names inside the fixed frame. */
const winnerSize = (name: string) => (name.length <= 9 ? 68 : name.length <= 14 ? 54 : name.length <= 20 ? 42 : 32);

/**
 * The reel's strip: random entrants sliding past, the winner at `target`, and
 * a couple of names after it so the window below the winner isn't empty. The
 * winner was already picked by the server's provably fair draw; this is only
 * the show.
 */
function buildStrip(pool: string[], winner: string) {
  const others = pool.filter((n) => n !== winner);
  const source = others.length ? others : [winner];
  const strip: string[] = [];
  for (let i = 0; i < ROWS_BEFORE; i++) {
    let name = source[Math.floor(Math.random() * source.length)];
    // Avoid the same name twice in a row when there's a choice.
    if (source.length > 1 && name === strip[strip.length - 1]) name = source[(source.indexOf(name) + 1) % source.length];
    strip.push(name);
  }
  const target = strip.length;
  strip.push(winner);
  for (let i = 0; i < 2; i++) strip.push(source[Math.floor(Math.random() * source.length)]);
  return { strip, target };
}

type Reel = { strip: string[]; target: number; sliding: boolean; landed: boolean };

/**
 * The 1920×1080 OBS browser source for a giveaway or raffle. Every state sits
 * in the same fixed 640×300 frame, so the source never grows, shrinks or shifts.
 * It's a short, wide rectangle so it doesn't cover the stream's chat.
 *   open   → countdown, the chat keyword and the entry count
 *   closed → "entries closed"
 *   drawn  → a slot-machine reel slides through the entrants and lands on the
 *            winner, then the winner card, which stays up until the next giveaway opens
 * The permanent link (kind `live`) follows whichever giveaway is running, keeps
 * the last winner up in between, and is `idle` (draws nothing) before the first draw.
 * `?preview=1` paints a dark stand-in for the stream so the layout is visible in a browser.
 */
export function DrawOverlay({ kind, token, initial, preview }: { kind: string; token: string; initial: OverlayState; preview: boolean }) {
  const [state, setState] = useState(initial);
  const [reel, setReel] = useState<Reel | null>(null);
  // A draw that was already done when OBS loaded skips the reel and shows the winner straight away.
  const [revealed, setRevealed] = useState(
    () => initial.status === 'drawn' && (!initial.drawnAt || Date.now() - new Date(initial.drawnAt).getTime() > ANIMATE_WITHIN_MS),
  );
  const played = useRef<string | null>(revealed ? initial.drawnAt : null);
  const countdown = useCountdown(state.status === 'open' ? state.closesAt : null);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/overlay/${kind}/${token}`, { cache: 'no-store' });
        if (res.ok && !stop) setState(await res.json());
      } catch {
        // Keep showing the last state; the next poll will catch up.
      }
    };
    const t = setInterval(tick, POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [kind, token]);

  // Latest state for the reel without restarting it on every poll.
  const latest = useRef(state);
  latest.current = state;

  // Play the reel once per draw. Keyed on the draw time only, so polls during the animation don't cancel it.
  useEffect(() => {
    const s = latest.current;
    if (s.status !== 'drawn' || !s.drawnAt || played.current === s.drawnAt) return;
    played.current = s.drawnAt;
    const winner = s.winners[0]?.name ?? null;
    if (!winner || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setReel(null);
      setRevealed(true);
      return;
    }
    setRevealed(false);
    setReel({ ...buildStrip(s.reel, winner), sliding: false, landed: false });
    // Two frames so the strip renders at its start position before the slide begins.
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => setReel((r) => (r ? { ...r, sliding: true } : r)));
    });
    const land = setTimeout(() => setReel((r) => (r ? { ...r, landed: true } : r)), REEL_MS);
    const reveal = setTimeout(() => {
      setReel(null);
      setRevealed(true);
    }, REEL_MS + LANDED_MS);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(land);
      clearTimeout(reveal);
    };
  }, [state.status, state.drawnAt]);

  // The permanent link moves on to the next giveaway, which starts from a clean slate.
  useEffect(() => {
    if (state.status === 'drawn') return;
    setReel(null);
    setRevealed(false);
  }, [state.status]);

  const drawing = reel !== null;

  return (
    <div className={`ov ov--draw${preview ? ' ov--preview' : ''}`}>
      {preview ? <div className="ov__stand-in">Stream gameplay · transparent in OBS</div> : null}

      {state.status === 'open' && !drawing ? (
        <section className="ov-panel ov-frame">
          <header className="ov-panel__head">
            <span className="ov-eyebrow">
              <span className="ov-dot" />
              {state.kind === 'raffle' ? 'Raffle open' : 'Giveaway live'}
            </span>
            <h1>{state.title}</h1>
          </header>
          <div className="ov-panel__body ov-solo">
            <div className="ov-call">
              {countdown ? (
                <>
                  <span className="ov-call__label" suppressHydrationWarning>
                    {state.kind === 'raffle' ? 'Raffle closes in' : countdown === '00:00' ? 'Drawing now…' : 'Giveaway draws in'}
                  </span>
                  {/* The server's second and the browser's can differ by one; the next tick settles it. */}
                  <b className="ov-call__clock" suppressHydrationWarning>
                    {countdown}
                  </b>
                </>
              ) : (
                <span className="ov-call__label">{state.kind === 'raffle' ? 'Raffle open' : 'Draw coming up soon'}</span>
              )}
              <span className="ov-call__how">
                {state.keyword ? (
                  <>
                    Type <b>{state.keyword}</b> in the Kick chat to enter
                  </>
                ) : state.kind === 'raffle' ? (
                  '1 ticket per $1k wagered · code STZY'
                ) : (
                  'Enter on SteezySpins.com'
                )}
              </span>
            </div>
            <div className="ov-count ov-count--row">
              <span>{state.entriesLabel}</span>
              <b>{state.entries.toLocaleString('en-US')}</b>
            </div>
            {state.kind === 'raffle' && state.prizes.length > 1 ? <div className="ov-prizes">{state.prizes.join(' · ')}</div> : null}
          </div>
        </section>
      ) : null}

      {state.status === 'closed' ? (
        <section className="ov-panel ov-frame">
          <header className="ov-panel__head">
            <span className="ov-eyebrow">Entries closed</span>
            <h1>{state.title}</h1>
          </header>
          <div className="ov-panel__body ov-solo">
            <div className="ov-call">
              <span className="ov-call__label">Entries closed</span>
              <b className="ov-call__clock ov-call__clock--text">Drawing in a moment…</b>
            </div>
            <div className="ov-count ov-count--row">
              <span>{state.entriesLabel}</span>
              <b>{state.entries.toLocaleString('en-US')}</b>
            </div>
          </div>
        </section>
      ) : null}

      {reel ? (
        <section className="ov-center ov-frame ov-reel" aria-live="polite">
          <span className="ov-eyebrow">
            {reel.landed ? 'We have a winner' : `Drawing · ${state.players.toLocaleString('en-US')} ${state.kind === 'raffle' ? 'players' : 'entries'}`}
          </span>
          <div className={`ov-slot${reel.landed ? ' is-landed' : reel.sliding ? ' is-sliding' : ''}`}>
            <div className="ov-slot__window" aria-hidden="true" />
            <ul
              className="ov-slot__strip"
              style={{
                // Row `i` sits in the middle of the three-row window at translateY(-(i - 1) rows).
                transform: `translateY(${-((reel.sliding ? reel.target : 1) - 1) * ROW_PX}px)`,
                transition: reel.sliding ? `transform ${REEL_MS}ms cubic-bezier(0.12, 0.72, 0.16, 1)` : 'none',
              }}
            >
              {reel.strip.map((name, i) => (
                <li key={i} className={`ov-slot__row${i === reel.target && reel.landed ? ' is-winner' : ''}`}>
                  {name}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {state.status === 'drawn' && revealed && !drawing ? (
        <section className="ov-center ov-frame ov-winner" aria-live="polite">
          <span className="ov-eyebrow">{state.winners.length > 1 ? 'Winners' : 'Winner'}</span>
          {state.winners.length ? (
            <>
              <div className="ov-winner__name" style={{ fontSize: winnerSize(state.winners[0].name) }}>
                {state.winners[0].name}
              </div>
              <div className="ov-winner__prize">{state.winners[0].prize}</div>
              {state.winners.length > 1 ? (
                <div className="ov-winner__more">
                  {state.winners.slice(1).map((w) => (
                    <span key={w.name + w.prize}>
                      {w.prize} · <b>{w.name}</b>
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="ov-winner__fair">Provably fair · verify on SteezySpins /fair</div>
            </>
          ) : (
            <div className="ov-winner__prize">No entries</div>
          )}
        </section>
      ) : null}

      {state.status === 'idle' ? null : (
        <div className="ov-brand">
          <span className="ov-dot" />
          SteezySpins <span>· code</span> <i>STZY</i>
        </div>
      )}
    </div>
  );
}
