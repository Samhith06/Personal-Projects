'use client';

import { useEffect, useRef, useState } from 'react';
import type { OverlayState } from '@/server/services/overlay';

const POLL_MS = 2000;
/** A draw younger than this plays the reel when the overlay sees it; older ones go straight to the winner. */
const ANIMATE_WITHIN_MS = 90_000;
/** How long the reel slides before it lands on the winner. */
const REEL_MS = 6000;
/** Pause on the landed reel before the winner banner. */
const LANDED_MS = 1400;
/** Height of one reel row, in px (matches .ov-slot__row). */
const ROW_PX = 52;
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

/** Winner name size that keeps long names on one line of the banner. */
const winnerSize = (name: string) => (name.length <= 10 ? 72 : name.length <= 15 ? 58 : name.length <= 20 ? 46 : 36);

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
 * The OBS browser source for a giveaway or raffle: a 900×200 banner (the same
 * shape as the stream's other banners), scaled to fit in OBS. Every state fills
 * the same banner, so the source never changes size.
 *   scheduled → "giveaway starts in 29:59": nobody can join yet
 *   open   → title and the chat keyword · countdown · entry count
 *   closed → "entries closed, drawing…"
 *   drawn  → a slot-machine reel slides through the entrants and lands on the
 *            winner, then the winner banner, which stays up until the next giveaway opens
 * The permanent link (kind `live`) follows whichever giveaway is running, keeps
 * the last winner up in between, and is `idle` (draws nothing) before the first draw.
 * `?preview=1` paints a dark stand-in behind it so the layout is visible in a browser.
 */
export function DrawOverlay({ kind, token, initial, preview }: { kind: string; token: string; initial: OverlayState; preview: boolean }) {
  const [state, setState] = useState(initial);
  const [reel, setReel] = useState<Reel | null>(null);
  // A draw that was already done when OBS loaded skips the reel and shows the winner straight away.
  const [revealed, setRevealed] = useState(
    () => initial.status === 'drawn' && (!initial.drawnAt || Date.now() - new Date(initial.drawnAt).getTime() > ANIMATE_WITHIN_MS),
  );
  const played = useRef<string | null>(revealed ? initial.drawnAt : null);
  const countdown = useCountdown(state.status === 'open' ? state.closesAt : state.status === 'scheduled' ? state.opensAt : null);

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
  const label = state.kind === 'raffle' ? 'Raffle' : 'Giveaway';
  const eyebrowRound = state.round ? ` · ${state.round}` : '';

  return (
    <div className={`ov ov--draw ov--banner${preview ? ' ov--preview' : ''}`}>
      {state.status === 'open' && !drawing ? (
        <section className="ov-bn ov-bn--open" key="open">
          <div className="ov-bn__info">
            <span className="ov-eyebrow">
              <span className="ov-dot" />
              {label} live{eyebrowRound}
            </span>
            <h1 className="ov-bn__title">{state.title}</h1>
            <span className="ov-bn__how">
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
          <div className="ov-bn__clock">
            <span suppressHydrationWarning>{countdown === '00:00' ? 'Drawing now' : state.kind === 'raffle' ? 'Closes in' : 'Draws in'}</span>
            {/* The server's second and the browser's can differ by one; the next tick settles it. */}
            <b suppressHydrationWarning>{countdown ?? '--:--'}</b>
          </div>
          <div className="ov-bn__count">
            <span>{state.entriesLabel}</span>
            <b>{state.entries.toLocaleString('en-US')}</b>
          </div>
        </section>
      ) : null}

      {state.status === 'scheduled' && !drawing ? (
        <section className="ov-bn ov-bn--open" key="scheduled">
          <div className="ov-bn__info">
            <span className="ov-eyebrow">
              <span className="ov-dot ov-dot--soon" />
              {label} coming up{eyebrowRound}
            </span>
            <h1 className="ov-bn__title">{state.title}</h1>
            <span className="ov-bn__how">
              {state.keyword ? (
                <>
                  Get ready to type <b>{state.keyword}</b> when it opens
                </>
              ) : (
                'Entries open when the timer hits zero'
              )}
            </span>
          </div>
          <div className="ov-bn__clock">
            <span suppressHydrationWarning>{countdown === '00:00' ? 'Opening now' : 'Starts in'}</span>
            <b suppressHydrationWarning>{countdown ?? '--:--'}</b>
          </div>
        </section>
      ) : null}

      {state.status === 'closed' && !drawing ? (
        <section className="ov-bn ov-bn--open" key="closed">
          <div className="ov-bn__info">
            <span className="ov-eyebrow">Entries closed{eyebrowRound}</span>
            <h1 className="ov-bn__title">{state.title}</h1>
            <span className="ov-bn__how">Drawing the winner in a moment…</span>
          </div>
          <div className="ov-bn__count">
            <span>{state.entriesLabel}</span>
            <b>{state.entries.toLocaleString('en-US')}</b>
          </div>
        </section>
      ) : null}

      {reel ? (
        <section className="ov-bn ov-bn--reel" key="reel" aria-live="polite">
          <div className="ov-bn__info">
            <span className="ov-eyebrow">{reel.landed ? 'We have a winner' : 'Drawing…'}</span>
            <h1 className="ov-bn__title ov-bn__title--sm">{state.title}</h1>
            <span className="ov-bn__how">
              {state.players.toLocaleString('en-US')} {state.kind === 'raffle' ? 'players' : 'entries'}
              {eyebrowRound}
            </span>
          </div>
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
        <section className="ov-bn ov-bn--winner" key="winner" aria-live="polite">
          <span className="ov-eyebrow">
            {state.winners.length > 1 ? 'Winners' : 'Winner'}
            {eyebrowRound}
          </span>
          {state.winners.length ? (
            <>
              <div className="ov-bn__winner" style={{ fontSize: winnerSize(state.winners[0].name) }}>
                {state.winners[0].name}
              </div>
              <div className="ov-bn__prize">
                {state.winners[0].prize}
                {state.winners.length > 1
                  ? state.winners.slice(1).map((w) => (
                      <span key={w.name + w.prize}>
                        {' '}
                        · {w.prize}: <b>{w.name}</b>
                      </span>
                    ))
                  : null}
                <span className="ov-bn__fair"> · provably fair</span>
              </div>
            </>
          ) : (
            <div className="ov-bn__prize">No entries this time</div>
          )}
        </section>
      ) : null}
    </div>
  );
}
