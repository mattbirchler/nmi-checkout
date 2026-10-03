/**
 * Where a block of code should be scrolled to after some of its lines changed, so the change can be seen.
 * `first` and `last` are the first and last changed lines, counted from 0. Everything else is in pixels.
 *
 * A change already in view moves nothing. Otherwise the first changed line goes to the top with one line of
 * what comes before it, or to the very top when that is what it takes to show the last changed line too. A
 * change taller than the block shows its start.
 */
export function scrollForChange({ lineHeight, padTop, viewHeight, scrollTop, first, last }: {
  lineHeight: number;
  /** The space above the first line of code. */
  padTop: number;
  viewHeight: number; scrollTop: number; first: number; last: number;
}): number {
  const top = padTop + first * lineHeight;
  const bottom = padTop + (last + 1) * lineHeight;
  if (top >= scrollTop && bottom <= scrollTop + viewHeight) return scrollTop;
  const withContext = top - lineHeight;
  return Math.max(0, bottom <= withContext + viewHeight ? withContext : top);
}
