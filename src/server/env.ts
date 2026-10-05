/**
  `v4Key` is "" for an account without one: everything works but surcharging. Nothing is surcharged on a test
  checkout, so the test account never needs one.
*/
export type Keys = { securityKey: string; v4Key: string; tokenizationKey: string };

export function keysFor(
  mode: "test" | "live",
  env: Record<string, string | undefined> = process.env,
): Keys | null {
  const p = mode === "live" ? "LIVE" : "TEST";
  const securityKey = env[`${p}_API`], v4Key = env[`${p}_V4`], tokenizationKey = env[`${p}_PUBLIC`];
  if (!securityKey || !tokenizationKey || (mode === "live" && !v4Key)) return null;
  return { securityKey, v4Key: v4Key ?? "", tokenizationKey };
}
