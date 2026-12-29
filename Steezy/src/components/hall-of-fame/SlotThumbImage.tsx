'use client';

import { useState, type ReactNode } from 'react';

/** A slot picture that swaps to `fallback` if its link is dead (some catalog images are). */
export function SlotThumbImage({ src, size, fallback }: { src: string; size: number; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;
  return (
    <img
      // The image can fail before React attaches onError, so check once on mount too.
      ref={(el) => {
        if (el?.complete && el.naturalWidth === 0) setFailed(true);
      }}
      className="slot-thumb"
      src={src}
      alt=""
      width={size}
      height={size}
      onError={() => setFailed(true)}
    />
  );
}
