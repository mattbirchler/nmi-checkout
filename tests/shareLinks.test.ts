import { test, expect } from "bun:test";
import { shareLinks, SAME_WIFI, THIS_COMPUTER_ONLY } from "../src/web/merchant/shareLinks";

const LAN = "http://192.168.1.20:3000";

test("the captions", () => {
  expect(SAME_WIFI).toBe("Scan with a phone on the same Wi-Fi.");
  expect(THIS_COMPUTER_ONLY).toBe("This code opens on this computer only.");
});

test("on this computer with a network address, the code holds the network link and the text link stays local", () => {
  expect(shareLinks("http://localhost:3000", LAN, "co_abc")).toEqual({
    link: "http://localhost:3000/c/co_abc", qrLink: "http://192.168.1.20:3000/c/co_abc", networkLink: "http://192.168.1.20:3000/c/co_abc", caption: SAME_WIFI,
  });
});

test("every way of naming this computer counts", () => {
  for (const origin of ["http://127.0.0.1:3000", "http://[::1]:3000", "http://LOCALHOST:3000", "http://app.localhost:3000"])
    expect(shareLinks(origin, LAN, "co_abc").qrLink).toBe("http://192.168.1.20:3000/c/co_abc");
});

test("on this computer with no network address, the code is the local link and says so", () => {
  for (const lan of [null, undefined, ""])
    expect(shareLinks("http://localhost:3000", lan, "co_abc")).toEqual({
      link: "http://localhost:3000/c/co_abc", qrLink: "http://localhost:3000/c/co_abc", networkLink: null, caption: THIS_COMPUTER_ONLY,
    });
});

test("opened from the network, the page's own link is used throughout, as before", () => {
  expect(shareLinks("http://192.168.1.20:3000", LAN, "co_abc")).toEqual({
    link: "http://192.168.1.20:3000/c/co_abc", qrLink: "http://192.168.1.20:3000/c/co_abc", networkLink: null, caption: null,
  });
  expect(shareLinks("https://pay.example.com", "http://10.0.0.7:3000", "co_abc")).toEqual({
    link: "https://pay.example.com/c/co_abc", qrLink: "https://pay.example.com/c/co_abc", networkLink: null, caption: null,
  });
});

test("a network origin that is not a plain http address is not put in a code", () => {
  for (const lan of ["javascript:alert(1)", "http://192.168.1.20:3000/elsewhere", "not an address", "http://user:pw@192.168.1.20:3000"])
    expect(shareLinks("http://localhost:3000", lan, "co_abc").qrLink).toBe("http://localhost:3000/c/co_abc");
});
