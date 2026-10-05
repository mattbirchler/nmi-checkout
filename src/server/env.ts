/** `v4Key` is "" for an account saved without one: everything works but surcharging. */
export type Keys = { securityKey: string; v4Key: string; tokenizationKey: string };

export function keysFor(
  mode: "test" | "live",
  env: Record<string, string | undefined> = process.env,
): Keys | null {
  const p = mode === "live" ? "LIVE" : "TEST";
  const securityKey = env[`${p}_API`], v4Key = env[`${p}_V4`], tokenizationKey = env[`${p}_PUBLIC`];
  if (!securityKey || !v4Key || !tokenizationKey) return null;
  return { securityKey, v4Key, tokenizationKey };
}
