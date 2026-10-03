import { test, expect } from "bun:test";
import { customerIp, isLoopback } from "../src/server/client";

test("loopback is 127.0.0.0/8 and ::1, in every form an address arrives in", () => {
  for (const address of ["127.0.0.1", "127.0.0.2", "127.255.255.254", "::1", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1", "::FFFF:127.0.0.1", "::ffff:7f00:1", "::ffff:7f00:0001"])
    expect([address, isLoopback(address)]).toEqual([address, true]);
});

test("anything else is not loopback, and neither is a missing address", () => {
  for (const address of [
    "192.168.1.20", "10.0.0.1", "128.0.0.1", "126.255.255.255", "1.127.0.0", "::ffff:192.168.1.20", "::ffff:c0a8:114",
    "fe80::1", "::", "::2", "1::1", "0.0.0.0", "1270.0.0.1", "127.0.0", "127.0.0.1.5", "127.0.0.256", "127.0.0.1 ",
    "localhost", "127.0.0.1, 192.168.1.20", "",
  ]) expect([address, isLoopback(address)]).toEqual([address, false]);
  expect(isLoopback(null)).toBe(false);
  expect(isLoopback(undefined)).toBe(false);
});

test("the customer address sent to the gateway is the peer's, and the forwarded header counts only behind a local proxy", () => {
  // A caller on the network: its own address, whatever header it sends.
  expect(customerIp("192.168.1.20", "8.8.8.8")).toBe("192.168.1.20");
  expect(customerIp("203.0.113.9", null)).toBe("203.0.113.9");
  // An IPv4 caller on a dual-stack socket is sent as plain IPv4.
  expect(customerIp("::ffff:192.168.1.20", "8.8.8.8")).toBe("192.168.1.20");
  expect(customerIp("2001:db8::7", null)).toBe("2001:db8::7");
  // A proxy on this machine: the first address it names.
  expect(customerIp("127.0.0.1", "203.0.113.9, 10.0.0.1")).toBe("203.0.113.9");
  expect(customerIp("::1", " 203.0.113.9 ")).toBe("203.0.113.9");
  // This machine itself, or no address at all: nothing worth sending.
  expect(customerIp("127.0.0.1", null)).toBe("");
  expect(customerIp("::1", "")).toBe("");
  expect(customerIp(null, "203.0.113.9")).toBe("");
  // A header that is not an address is not passed on.
  expect(customerIp("127.0.0.1", "<script>")).toBe("");
});
