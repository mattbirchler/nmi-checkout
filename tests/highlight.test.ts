import { test, expect } from "bun:test";
import { parseConfig } from "../src/shared/config";
import { TEMPLATES } from "../src/shared/templates";
import { minimalBody } from "../src/web/merchant/dev/request";
import { toCurl, toJavaScript, toJson, toPython } from "../src/web/merchant/dev/snippets";
import { tokenize, type Token } from "../src/web/merchant/dev/highlight";

const ORIGIN = "http://localhost:3000";
const NASTY = "it's \"quoted\" back\\slash\nnew line $HOME `tick` // not a comment # nor this 'end' 12 true";

const BODIES: unknown[] = [
  ...TEMPLATES.map((t) => {
    const r = parseConfig({ name: t.label, ...(t.config as object) });
    if (!r.ok) throw new Error("bad template");
    return minimalBody(r.config);
  }),
  { name: NASTY, charge: { type: "fixed", amount: 100, description: NASTY }, flags: [true, false, null, -1.5, 2e3], empty: {}, list: [] },
  JSON.parse('{"name":"proto","__proto__":{"polluted":true}}'),
];

const join = (lines: Token[][]) => lines.map((line) => line.map((t) => t.text).join("")).join("\n");
const kinds = (line: Token[]) => line.filter((t) => t.text.trim() !== "").map((t) => [t.kind, t.text]);
/** The tokens of the first line that contains `text`. */
const lineWith = (lines: Token[][], text: string) => lines.find((line) => line.map((t) => t.text).join("").includes(text))!;

test("the tokens of every snippet join back into the snippet exactly", () => {
  expect(BODIES.length).toBe(6);
  for (const body of BODIES) {
    const sources = [
      ["json", toJson(body)], ["shell", toCurl(ORIGIN, body)],
      ["javascript", toJavaScript(ORIGIN, body)], ["python", toPython(ORIGIN, body)],
    ] as const;
    for (const [language, code] of sources) {
      const lines = tokenize(code, language);
      expect(join(lines)).toBe(code);
      expect(lines).toHaveLength(code.split("\n").length);
      for (const line of lines) for (const token of line) expect(token.text).not.toBe("");
    }
  }
});

test("any text at all joins back, in every language", () => {
  const odd = ["", "\n", "\n\n", "'", '"', '"unclosed', "'unclosed\nmore", "# c\n// c", "a\\", "{\"a\":", "\t x  \n", "-", "1.", "été 😀  "];
  for (const code of odd) {
    for (const language of ["json", "shell", "javascript", "python"] as const) expect(join(tokenize(code, language))).toBe(code);
  }
});

test("JSON keys are keys, string values are strings, and the rest is classified", () => {
  const lines = tokenize(toJson({ name: "Invoice: 1042", charge: { amount: 48500, ok: true, off: false, none: null, rate: -1.5 }, tags: ["a", "b"] }), "json");
  expect(kinds(lines[0]!)).toEqual([["punct", "{"]]);
  expect(kinds(lines[1]!)).toEqual([["key", '"name"'], ["punct", ":"], ["string", '"Invoice: 1042"'], ["punct", ","]]);
  expect(kinds(lineWith(lines, "amount"))).toEqual([["key", '"amount"'], ["punct", ":"], ["number", "48500"], ["punct", ","]]);
  expect(kinds(lineWith(lines, '"ok"'))).toContainEqual(["keyword", "true"]);
  expect(kinds(lineWith(lines, '"off"'))).toContainEqual(["keyword", "false"]);
  expect(kinds(lineWith(lines, '"none"'))).toContainEqual(["keyword", "null"]);
  expect(kinds(lineWith(lines, '"rate"'))).toContainEqual(["number", "-1.5"]);
  // An item of a list is a value, not a key, although nothing but a comma follows it.
  expect(kinds(lineWith(lines, '"a"'))).toEqual([["string", '"a"'], ["punct", ","]]);
});

test("a string holding quotes, comment marks and numbers stays one string", () => {
  for (const language of ["json", "shell", "javascript", "python"] as const) {
    const body = { name: NASTY };
    const code = { json: toJson, shell: (b: unknown) => toCurl(ORIGIN, b), javascript: (b: unknown) => toJavaScript(ORIGIN, b), python: (b: unknown) => toPython(ORIGIN, b) }[language](body);
    const line = lineWith(tokenize(code, language), '"name"');
    expect(kinds(line).map(([kind]) => kind)).toEqual(["key", "punct", "string"]);
  }
});

test("comment lines are comments", () => {
  const note = ["Concept API.", "A production integration would also send your API key."];
  const comments = (lines: Token[][]) => lines.filter((line) => line.some((t) => t.kind === "comment"));
  expect(comments(tokenize(toCurl(ORIGIN, {}), "shell"))).toEqual(note.map((text) => [{ kind: "comment", text: `# ${text}` }]));
  expect(comments(tokenize(toPython(ORIGIN, {}), "python"))).toEqual(note.map((text) => [{ kind: "comment", text: `# ${text}` }]));
  expect(comments(tokenize(toJavaScript(ORIGIN, {}), "javascript"))).toEqual(note.map((text) => [{ kind: "comment", text: `// ${text}` }]));
});

test("curl: the command, its flags, the quoted URL, the header and the JSON inside the quoted body", () => {
  const lines = tokenize(toCurl(ORIGIN, { name: "it's", charge: { type: "fixed", amount: 2500 } }), "shell");
  // The URL is one string, port and all: only the word after -d is a body.
  expect(kinds(lineWith(lines, "curl "))).toEqual([["keyword", "curl"], ["key", "-X"], ["plain", "POST"], ["string", `'${ORIGIN}/api/checkouts'`], ["punct", "\\"]]);
  expect(kinds(lineWith(lines, "-H "))).toEqual([["key", "-H"], ["string", '"Content-Type: application/json"'], ["punct", "\\"]]);
  expect(kinds(lineWith(lines, "-d "))).toEqual([["key", "-d"], ["punct", "'"], ["punct", "{"]]);
  // The shell's escaped quote sits inside the JSON string and does not end the body.
  expect(kinds(lineWith(lines, '"name"'))).toEqual([["key", '"name"'], ["punct", ":"], ["string", `"it'\\''s"`], ["punct", ","]]);
  expect(kinds(lineWith(lines, "amount"))).toEqual([["key", '"amount"'], ["punct", ":"], ["number", "2500"]]);
  expect(kinds(lines.at(-1)!)).toEqual([["punct", "}"], ["punct", "'"]]);
});

test("shell: a single-quoted word is one string, and only the word after -d or --data is a JSON body", () => {
  const one = (code: string) => kinds(tokenize(code, "shell")[0]!);
  expect(one(`curl 'http://h:3000/a?b=1' -H 'X-Note: it'\\''s 12' \\`)).toEqual([
    ["keyword", "curl"], ["string", "'http://h:3000/a?b=1'"], ["key", "-H"], ["string", `'X-Note: it'\\''s 12'`], ["punct", "\\"],
  ]);
  for (const flag of ["-d", "--data"]) {
    expect(one(`curl ${flag} '{"a": 1}' 'http://h:3000'`)).toEqual([
      ["keyword", "curl"], ["key", flag], ["punct", "'"], ["punct", "{"], ["key", '"a"'], ["punct", ":"], ["number", "1"], ["punct", "}"], ["punct", "'"],
      ["string", "'http://h:3000'"],
    ]);
  }
  // Never closed: the rest of the line, and the line only.
  expect(tokenize("curl 'http://h\n-X POST", "shell").map(kinds)).toEqual([
    [["keyword", "curl"], ["string", "'http://h"]],
    [["key", "-X"], ["plain", "POST"]],
  ]);
});

test("JavaScript: keywords, bare and quoted keys, strings and values", () => {
  const lines = tokenize(toJavaScript(ORIGIN, { name: "x", on: true, off: false, none: null, n: 12 }), "javascript");
  expect(kinds(lineWith(lines, "const payload"))).toEqual([["keyword", "const"], ["plain", "payload"], ["punct", "="], ["punct", "{"]]);
  expect(kinds(lineWith(lines, '"name"'))).toEqual([["key", '"name"'], ["punct", ":"], ["string", '"x"'], ["punct", ","]]);
  expect(kinds(lineWith(lines, "const res")).slice(0, 4)).toEqual([["keyword", "const"], ["plain", "res"], ["punct", "="], ["keyword", "await"]]);
  expect(kinds(lineWith(lines, "const res"))).toContainEqual(["string", `"${ORIGIN}/api/checkouts"`]);
  expect(kinds(lineWith(lines, "method"))).toEqual([["key", "method"], ["punct", ":"], ["string", '"POST"'], ["punct", ","]]);
  expect(kinds(lineWith(lines, "headers"))).toContainEqual(["key", '"Content-Type"']);
  expect(kinds(lineWith(lines, "body:"))).toEqual([
    ["key", "body"], ["punct", ":"], ["plain", "JSON"], ["punct", "."], ["plain", "stringify"], ["punct", "("], ["plain", "payload"], ["punct", ")"], ["punct", ","],
  ]);
  expect(kinds(lineWith(lines, '"on"'))).toContainEqual(["keyword", "true"]);
  expect(kinds(lineWith(lines, '"off"'))).toContainEqual(["keyword", "false"]);
  expect(kinds(lineWith(lines, '"none"'))).toContainEqual(["keyword", "null"]);
  expect(kinds(lineWith(lines, '"n"'))).toContainEqual(["number", "12"]);
});

test("Python: import, True, False and None are keywords, and dict keys are keys", () => {
  const code = toPython(ORIGIN, { name: "x", on: true, off: false, none: null, n: 12 });
  const lines = tokenize(code, "python");
  expect(kinds(lineWith(lines, "import"))).toEqual([["keyword", "import"], ["plain", "requests"]]);
  // A blank line is a line with no tokens.
  const blank = code.split("\n").flatMap((text, i) => (text === "" ? [i] : []));
  expect(blank.length).toBeGreaterThan(0);
  for (const i of blank) expect(lines[i]).toEqual([]);
  expect(kinds(lineWith(lines, "payload = "))).toEqual([["plain", "payload"], ["punct", "="], ["punct", "{"]]);
  expect(kinds(lineWith(lines, '"name"'))).toEqual([["key", '"name"'], ["punct", ":"], ["string", '"x"'], ["punct", ","]]);
  expect(kinds(lineWith(lines, '"on"'))).toContainEqual(["keyword", "True"]);
  expect(kinds(lineWith(lines, '"off"'))).toContainEqual(["keyword", "False"]);
  expect(kinds(lineWith(lines, '"none"'))).toContainEqual(["keyword", "None"]);
  expect(kinds(lineWith(lines, '"n"'))).toContainEqual(["number", "12"]);
  expect(kinds(lineWith(lines, "requests.post"))).toEqual([
    ["plain", "response"], ["punct", "="], ["plain", "requests"], ["punct", "."], ["plain", "post"], ["punct", "("],
    ["string", `"${ORIGIN}/api/checkouts"`], ["punct", ","], ["plain", "json"], ["punct", "="], ["plain", "payload"], ["punct", ")"],
  ]);
  // The subscript at the end is a string, not a key.
  expect(kinds(lineWith(lines, "print"))).toContainEqual(["string", '"url"']);
});
