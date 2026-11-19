'use client';

import { useEffect, useRef } from 'react';

/**
 * The Christmas raffle's animated background (three.js), loaded only in the
 * browser after the page is up — same behaviour as the home page chips:
 *
 *   - The CSS gradient underneath is the poster: it shows until the first frame
 *     and stays if WebGL is missing.
 *   - Pauses when scrolled out of view or the tab is hidden.
 *   - prefers-reduced-motion: one still frame, no animation.
 *   - Phones get fewer objects and a lower pixel ratio.
 *
 * Fills its nearest positioned parent.
 */
export function ChristmasBackground() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const probe = document.createElement('canvas');
      if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) return;

      const { createChristmasScene } = await import('./christmas-scene');
      if (disposed) return;

      const narrow = window.matchMedia('(max-width: 760px)').matches;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const scene = await createChristmasScene(el, {
        density: narrow ? 0.6 : 1,
        maxPixelRatio: narrow ? 1 : 1.5,
      });
      if (disposed) {
        scene.dispose();
        return;
      }
      el.dataset.ready = 'true';

      if (reduced) {
        scene.renderStill();
        cleanup = () => scene.dispose();
        return;
      }

      let visible = true;
      const sync = () => (visible && !document.hidden ? scene.start() : scene.stop());
      const io = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        sync();
      });
      io.observe(el);
      document.addEventListener('visibilitychange', sync);
      sync();

      cleanup = () => {
        io.disconnect();
        document.removeEventListener('visibilitychange', sync);
        scene.dispose();
      };
    })().catch((error) => console.warn('[christmas] background unavailable', error));

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return <div ref={host} className="xmas__scene" aria-hidden="true" />;
}
