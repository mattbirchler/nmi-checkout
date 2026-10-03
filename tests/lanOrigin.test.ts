import { test, expect, afterEach } from "bun:test";
import { lanOrigin, type Interfaces } from "../src/server/lanOrigin";
import { startTestServer } from "./helpers";

const v4 = (address: string, internal = false) => ({ address, family: "IPv4", internal });
const v6 = (address: string, internal = false) => ({ address, family: "IPv6", internal });
const LOOPBACK: Interfaces = { lo0: [v4("127.0.0.1", true), v6("::1", true)] };

test("the address on the local network is chosen, with the port the server listens on", () => {
  expect(lanOrigin({ ...LOOPBACK, en0: [v6("fe80::1"), v4("192.168.1.20")] }, 3000)).toBe("http://192.168.1.20:3000");
  expect(lanOrigin({ en0: [v4("10.0.0.7")] }, 8080)).toBe("http://10.0.0.7:8080");
  expect(lanOrigin({ en0: [v4("172.20.3.4")] }, 3000)).toBe("http://172.20.3.4:3000");
});

test("a private address is chosen over a public one, whichever comes first", () => {
  expect(lanOrigin({ en5: [v4("203.0.113.9")], en0: [v4("192.168.1.20")] }, 3000)).toBe("http://192.168.1.20:3000");
  expect(lanOrigin({ en0: [v4("192.168.1.20")], en5: [v4("203.0.113.9")] }, 3000)).toBe("http://192.168.1.20:3000");
  // 172.15 and 172.32 are outside the private block.
  expect(lanOrigin({ en5: [v4("172.32.0.1")], en0: [v4("172.16.0.9")] }, 3000)).toBe("http://172.16.0.9:3000");
});

test("a public address is used when it is the only one", () => {
  expect(lanOrigin({ ...LOOPBACK, en0: [v4("203.0.113.9")] }, 3000)).toBe("http://203.0.113.9:3000");
});

test("link-local addresses and virtual interfaces are passed over", () => {
  expect(lanOrigin({ en0: [v4("169.254.10.2")] }, 3000)).toBeNull();
  expect(lanOrigin({ utun3: [v4("10.8.0.2")], bridge100: [v4("192.168.64.1")], docker0: [v4("172.17.0.1")], en0: [v4("192.168.1.20")] }, 3000))
    .toBe("http://192.168.1.20:3000");
  expect(lanOrigin({ utun3: [v4("10.8.0.2")], vmnet8: [v4("172.16.5.1")], "vEthernet (WSL)": [v4("172.29.0.1")] }, 3000)).toBeNull();
});

test("with no address on a network there is no origin", () => {
  expect(lanOrigin({}, 3000)).toBeNull();
  expect(lanOrigin(LOOPBACK, 3000)).toBeNull();
  expect(lanOrigin({ en0: undefined }, 3000)).toBeNull();
});

test("an IPv6 address alone gives no origin", () => {
  expect(lanOrigin({ ...LOOPBACK, en0: [v6("fe80::1c2d:3e4f"), v6("2001:db8::7")] }, 3000)).toBeNull();
});

test("the family is read whether it is given as a word or as a number", () => {
  expect(lanOrigin({ en0: [{ address: "192.168.1.20", family: 4, internal: false }] }, 3000)).toBe("http://192.168.1.20:3000");
});

let s: ReturnType<typeof startTestServer>;
afterEach(() => { s?.stop(); });

test("the account answer carries the network origin, or null when there is none", async () => {
  s = startTestServer({ lanOrigin: () => "http://192.168.1.20:3000" });
  expect(await (await fetch(`${s.url}/api/account`)).json()).toEqual({ modes: { test: true, live: expect.any(Boolean) }, lanOrigin: "http://192.168.1.20:3000" });
  s.stop();
  s = startTestServer();
  expect((await (await fetch(`${s.url}/api/account`)).json() as any).lanOrigin).toBeNull();
});

test("a caller on the network is not told the network origin", async () => {
  s = startTestServer({ clientAddress: () => "192.168.1.31", lanOrigin: () => "http://192.168.1.20:3000" });
  const res = await fetch(`${s.url}/api/account`);
  expect(res.status).toBe(403);
  expect(JSON.stringify(await res.json())).not.toContain("192.168.1.20");
});
