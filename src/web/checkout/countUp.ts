import { useEffect, useRef, useState } from "react";

/** How long a total takes to count to its new value, in milliseconds. */
export const COUNT_DURATION = 200;

/** The amount to show part way through a count, in whole cents. Eases out, and lands exactly on `to`. */
export function amountAt(from: number, to: number, progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  if (t === 1) return to;
  const eased = 1 - (1 - t) ** 3;
  return Math.round(from + (to - from) * eased);
}

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Follows `target`, counting from the amount on screen to a new one. Null means there is no amount to show.
 * An amount that appears from nothing, and any change under reduced motion, is shown at once.
 */
export function useCountedAmount(target: number | null): number | null {
  const [shown, setShown] = useState(target);
  // What is on screen now, read when a new count starts part way through an old one.
  const current = useRef(target);

  useEffect(() => {
    const from = current.current;
    if (target === null || from === null || from === target || reducedMotion()) {
      current.current = target;
      setShown(target);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const value = amountAt(from, target, (now - start) / COUNT_DURATION);
      current.current = value;
      setShown(value);
      if (value !== target) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return shown;
}
