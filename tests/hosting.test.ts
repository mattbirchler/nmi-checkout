import { test, expect } from "bun:test";
import { readHosting } from "../src/server/hosting";

const SECRET = "s".repeat(32);

test("with nothing set, the server is local and keeps its data beside the code", () => {
  expect(readHosting({})).toEqual({ origin: null, dataDir: "data", clientIpHeader: null, secret: null, error: null, warnings: [] });
});

test("a public address makes it hosted, and Railway's domain and volume are picked up", () => {
  expect(readHosting({ PUBLIC_URL: "https://pay.example.com/", KEYS_SECRET: SECRET, DATA_DIR: "/data", CLIENT_IP_HEADER: "CF-Connecting-IP" }))
    .toEqual({ origin: "https://pay.example.com", dataDir: "/data", clientIpHeader: "cf-connecting-ip", secret: SECRET, error: null, warnings: [] });
  const railway = readHosting({ RAILWAY_PUBLIC_DOMAIN: "nmi.up.railway.app", RAILWAY_VOLUME_MOUNT_PATH: "/vol", KEYS_SECRET: SECRET });
  expect(railway).toMatchObject({ origin: "https://nmi.up.railway.app", dataDir: "/vol", clientIpHeader: "x-real-ip", error: null, warnings: [] });
});

test("a hosted server will not start without a long enough secret", () => {
  expect(readHosting({ PUBLIC_URL: "https://pay.example.com" }).error).toContain("KEYS_SECRET");
  expect(readHosting({ PUBLIC_URL: "https://pay.example.com", KEYS_SECRET: "short" }).error).toContain("KEYS_SECRET");
  expect(readHosting({ PUBLIC_URL: "not an address", KEYS_SECRET: SECRET }).error).toContain("PUBLIC_URL");
});

test("the test account in a hosted server's environment is expected, and raises no warning", () => {
  const { warnings } = readHosting({ PUBLIC_URL: "https://pay.example.com", KEYS_SECRET: SECRET, DATA_DIR: "/data", CLIENT_IP_HEADER: "x-real-ip", TEST_API: "key", TEST_PUBLIC: "key" });
  expect(warnings).toEqual([]);
});

test("a hosted server is warned about a missing volume and about live keys in its environment", () => {
  const { warnings, error } = readHosting({ PUBLIC_URL: "https://pay.example.com", KEYS_SECRET: SECRET, LIVE_API: "key" });
  expect(error).toBeNull();
  expect(warnings).toHaveLength(3);
  expect(warnings[0]).toContain("volume");
  expect(warnings[1]).toContain("ignored");
  expect(warnings[2]).toContain("CLIENT_IP_HEADER");
});
