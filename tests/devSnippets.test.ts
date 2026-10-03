import { test, expect, afterAll } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync, readFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseConfig } from "../src/shared/config";
import { TEMPLATES } from "../src/shared/templates";
import { minimalBody } from "../src/web/merchant/dev/request";
import { toCurl, toJavaScript, toJson, toPython } from "../src/web/merchant/dev/snippets";

const ORIGIN = "http://localhost:3000";
/** The note that opens every snippet, on two short lines so neither is cut off in a narrow code block. */
const NOTE = ["Concept API.", "A production integration would also send your API key."];
const note = (mark: string) => NOTE.map((line) => `${mark} ${line}`);

const NASTY = "it's \"quoted\" back\\slash\nnew line $HOME `tick` </script> café 😀 a\u2028b\u2029c tab\t\r\u0001 \\n 'end'";

function template(key: string) {
  const t = TEMPLATES.find((x) => x.key === key)!;
  const r = parseConfig({ name: t.label, ...(t.config as object) });
  if (!r.ok) throw new Error("bad template");
  return minimalBody(r.config);
}

/** Bodies the snippets must carry exactly: every template, strings that are hard to quote, and every JSON value type. */
const BODIES: Record<string, unknown>[] = [
  ...TEMPLATES.map((t) => template(t.key)),
  { name: NASTY, charge: { type: "fixed", amount: 100, description: NASTY }, content: { headline: NASTY, blocks: [{ id: "b", text: NASTY }], links: [] } },
  { name: "x", flags: [true, false, null], nested: { empty: {}, list: [], n: -1.5, big: 12345678901 }, "k'ey\"\\": NASTY },
  { name: "\ud800 lone surrogate \udc00" },
  JSON.parse('{"name":"proto","__proto__":{"polluted":true},"charge":{"__proto__":1}}'),
];

const tmp = mkdtempSync(join(tmpdir(), "devsnippets-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let counter = 0;
const file = (name: string, text: string, mode?: number) => {
  const path = join(tmp, `${counter++}-${name}`);
  writeFileSync(path, text);
  if (mode) chmodSync(path, mode);
  return path;
};

/** Own enumerable view of a value, so an own "__proto__" key shows up in comparisons. */
const same = (a: unknown, b: unknown) => expect(JSON.stringify(a)).toBe(JSON.stringify(b));

test("toJson is two-space pretty-printed, one key per line", () => {
  expect(toJson({ name: "x", charge: { type: "fixed", amount: 1 } })).toBe('{\n  "name": "x",\n  "charge": {\n    "type": "fixed",\n    "amount": 1\n  }\n}');
});

test("every snippet starts with the concept API comment and posts to origin/api/checkouts", () => {
  const body = template("order");
  const curl = toCurl(ORIGIN, body);
  const js = toJavaScript(ORIGIN, body);
  const py = toPython(ORIGIN, body);
  expect(curl.split("\n").slice(0, 2)).toEqual(note("#"));
  expect(js.split("\n").slice(0, 2)).toEqual(note("//"));
  expect(py.split("\n").slice(0, 2)).toEqual(note("#"));
  // Short enough not to be the line that is cut off in the builder's code block.
  for (const line of note("//")) expect(line.length).toBeLessThanOrEqual(60);
  for (const s of [curl, js, py]) expect(s).toContain(`${ORIGIN}/api/checkouts`);
});

test("curl has the command, header and -d lines", () => {
  const curl = toCurl(ORIGIN, { name: "x" });
  expect(curl).toContain(`curl -X POST '${ORIGIN}/api/checkouts' \\\n  -H "Content-Type: application/json" \\\n  -d '{`);
  expect(curl.endsWith("}'")).toBe(true);
});

/** The lines of the payload block in a snippet: from the "payload = {" line through its closing brace line. */
function payloadLines(snippet: string, start: string, end: string): string[] {
  const lines = snippet.split("\n");
  const from = lines.findIndex((l) => l.startsWith(start));
  expect(from).toBeGreaterThan(-1);
  const to = lines.indexOf(end, from);
  expect(to).toBeGreaterThan(from);
  return [lines[from]!.slice(start.length - 1), ...lines.slice(from + 1, to), end.slice(0, 1)];
}

test("the JSON in each snippet is the same pretty-printed JSON, one key per line", () => {
  const body = { name: "x", charge: { type: "fixed", amount: 100 }, items: [{ id: "a", qty: 2 }], tags: [] };
  const json = toJson(body);
  expect(toCurl(ORIGIN, body)).toContain(json);
  // JavaScript and Python carry the same lines at the left margin, in a payload variable.
  expect(payloadLines(toJavaScript(ORIGIN, body), "const payload = {", "};").join("\n")).toBe(json);
  expect(payloadLines(toPython(ORIGIN, body), "payload = {", "}").join("\n")).toBe(json);
});

test("Python payload lines equal toJson lines once True/False/None are mapped back", () => {
  const body = { name: "x", a: true, b: false, c: null, d: [true, null], e: { f: false } };
  const lines = payloadLines(toPython(ORIGIN, body), "payload = {", "}");
  const mapped = lines.map((l) => l.replace(/\bTrue\b/g, "true").replace(/\bFalse\b/g, "false").replace(/\bNone\b/g, "null"));
  expect(mapped.join("\n")).toBe(toJson(body));
});

test("JavaScript and Python lay out the snippet as a payload variable then the request", () => {
  const body = { name: "x" };
  expect(toJavaScript(ORIGIN, body)).toBe([
    ...note("//"),
    `const payload = {`,
    `  "name": "x"`,
    `};`,
    ``,
    `const res = await fetch("${ORIGIN}/api/checkouts", {`,
    `  method: "POST",`,
    `  headers: { "Content-Type": "application/json" },`,
    `  body: JSON.stringify(payload),`,
    `});`,
    `const checkout = await res.json();`,
    `console.log(checkout.url);`,
  ].join("\n"));
  expect(toPython(ORIGIN, body)).toBe([
    ...note("#"),
    `import requests`,
    ``,
    `payload = {`,
    `  "name": "x"`,
    `}`,
    ``,
    `response = requests.post("${ORIGIN}/api/checkouts", json=payload)`,
    `print(response.json()["url"])`,
  ].join("\n"));
});

test("curl: the -d argument reaches curl byte for byte through sh", () => {
  const fakeCurl = file("curl", '#!/bin/sh\nwhile [ $# -gt 0 ]; do if [ "$1" = "-d" ]; then printf %s "$2"; fi; shift; done\n', 0o755);
  const bin = join(tmp, "bin");
  Bun.spawnSync(["mkdir", "-p", bin]);
  Bun.spawnSync(["cp", fakeCurl, join(bin, "curl")]);
  for (const body of BODIES) {
    const snippet = toCurl(ORIGIN, body);
    const r = Bun.spawnSync(["sh", "-c", snippet], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: "/home/should-not-expand" } });
    expect(r.stderr.toString()).toBe("");
    expect(r.stdout.toString()).toBe(toJson(body));
    same(JSON.parse(r.stdout.toString()), body);
  }
});

test("curl: a hostile origin stays one quoted URL argument and runs nothing", () => {
  const bin = join(tmp, "bin2");
  const cwd = join(tmp, "cwd2");
  Bun.spawnSync(["mkdir", "-p", bin, cwd]);
  writeFileSync(join(bin, "curl"), '#!/bin/sh\nfor a in "$@"; do printf "%s\\0" "$a"; done\n');
  chmodSync(join(bin, "curl"), 0o755);
  const origin = "http://evil.example'; touch PWNED; '";
  const r = Bun.spawnSync(["sh", "-c", toCurl(origin, { name: "x" })], { cwd, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  expect(r.stderr.toString()).toBe("");
  expect(existsSync(join(cwd, "PWNED"))).toBe(false);
  const args = r.stdout.toString().split("\0");
  expect(args).toContain(`${origin}/api/checkouts`);
});

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<void>;

test("JavaScript: runs with a stubbed fetch and sends exactly the body", async () => {
  for (const body of BODIES) {
    const calls: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
    const logs: unknown[] = [];
    const fetchStub = async (url: string, init: never) => {
      calls.push({ url, init });
      return { json: async () => ({ url: "http://localhost:3000/c/abc" }) };
    };
    await new AsyncFunction("fetch", "console", toJavaScript(ORIGIN, body))(fetchStub, { log: (v: unknown) => logs.push(v) });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${ORIGIN}/api/checkouts`);
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.headers["Content-Type"]).toBe("application/json");
    expect(calls[0]!.init.body).toBe(JSON.stringify(body));
    expect(logs).toEqual(["http://localhost:3000/c/abc"]);
  }
});

test("JavaScript: the literal is valid for U+2028, U+2029 and an own __proto__ key", () => {
  const js = toJavaScript(ORIGIN, JSON.parse('{"name":"a\u2028b\u2029c","__proto__":{"x":1}}'));
  // Written as escapes, so older engines and editors never see a raw line separator in a string.
  expect(js).not.toContain("\u2028");
  expect(js).not.toContain("\u2029");
  // A plain __proto__ key in a literal would set the prototype, so it is written as a computed key.
  expect(js).toContain('["__proto__"]');
});

test("Python: uses Python literals", () => {
  const py = toPython(ORIGIN, { name: "x", a: true, b: false, c: null, d: [] , e: {} });
  expect(py).toContain("True");
  expect(py).toContain("False");
  expect(py).toContain("None");
  expect(py).not.toMatch(/\b(true|false|null)\b/);
  expect(py).toContain("requests.post(");
  expect(py).toContain('print(response.json()["url"])');
});

const pyRun = (snippet: string) => {
  const dir = mkdtempSync(join(tmp, "py-"));
  const out = join(dir, "out.json");
  writeFileSync(join(dir, "requests.py"), [
    "import json as _j, os",
    "class _R:",
    '    def json(self): return {"url": "http://localhost:3000/c/abc"}',
    "def post(url, json=None, **kw):",
    '    open(os.environ["OUT"], "w", encoding="utf-8").write(_j.dumps({"url": url, "body": json}))',
    "    return _R()",
    "",
  ].join("\n"));
  writeFileSync(join(dir, "snippet.py"), snippet, "utf-8");
  const r = Bun.spawnSync(["python3", join(dir, "snippet.py")], { cwd: dir, env: { ...process.env, OUT: out, PYTHONIOENCODING: "utf-8" } });
  return { r, sent: () => JSON.parse(readFileSync(out, "utf-8")) as { url: string; body: unknown } };
};

test("Python: python3 is available (this must never be skipped)", () => {
  expect(Bun.which("python3")).toBeTruthy();
});

test("Python: the dict literal is read back as exactly the body", () => {
  for (const body of BODIES) {
    const { r, sent } = pyRun(toPython(ORIGIN, body));
    expect(r.stderr.toString()).toBe("");
    expect(r.stdout.toString()).toBe("http://localhost:3000/c/abc\n");
    const got = sent();
    expect(got.url).toBe(`${ORIGIN}/api/checkouts`);
    same(got.body, body);
  }
});
