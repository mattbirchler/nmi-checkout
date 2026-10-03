/**
  Zero-based indexes of the lines in `after` that are new or different compared with `before`.
  A real longest common subsequence over lines, so an inserted block marks only its own lines and a removed block marks nothing.
  O(n * m) in time and space, which is fine for the few hundred lines of a request.
*/
export function changedLines(before: string, after: string): number[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;

  // lcs[i][j] is the length of the longest common subsequence of a[i..] and b[j..].
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }

  const changed: number[] = [];
  let i = 0;
  let j = 0;
  while (j < m) {
    if (i < n && a[i] === b[j]) { i++; j++; }
    else if (i < n && lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++; // a[i] was removed
    else changed.push(j++);                                      // b[j] is new
  }
  return changed;
}
