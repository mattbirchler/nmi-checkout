/**
 * What to call one row of a list when naming its controls for a screen reader: "Remove item Stoneware mug".
 * A row is called by its own name where that is enough. Rows that share a name get their position in front,
 * "2, Stoneware mug", and a row with no name yet is called by its position alone.
 */
export function rowName(names: readonly string[], index: number): string {
  const key = (name: string) => name.trim().toLowerCase();
  const own = (names[index] ?? "").trim();
  if (!own) return String(index + 1);
  const shared = names.filter((name) => key(name) === key(own)).length > 1;
  return shared ? `${index + 1}, ${own}` : own;
}
