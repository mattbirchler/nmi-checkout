/** Opens every snippet. Two short lines, so neither runs past the edge of a narrow code block. */
const NOTE = ["Concept API.", "A production integration would also send your API key."];
const note = (mark: string) => NOTE.map((line) => `${mark} ${line}`);

const endpoint = (origin: string) => `${origin}/api/checkouts`;

/** The request body as pretty-printed JSON: two-space indent, one key per line. Every snippet carries these same lines. */
export function toJson(body: unknown): string {
  return JSON.stringify(body, null, 2);
}

/**
  curl with the URL and body in single quotes. A POSIX shell reads everything inside single quotes literally ($HOME, backticks,
  backslashes, newlines), so the only character to handle is the quote itself, written as close-quote, escaped quote, reopen.
*/
export function toCurl(origin: string, body: unknown): string {
  const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
  return [
    ...note("#"),
    `curl -X POST ${quote(endpoint(origin))} \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d ${quote(toJson(body))}`,
  ].join("\n");
}

/**
  JSON text is a valid JavaScript object literal, with two exceptions that are handled here:
  - U+2028 and U+2029 are written as escapes, so no raw line separator sits inside a string (they are legal in strings
    since ES2019 but editors and older engines still choke on them). They can only appear inside strings, so this is safe.
  - A `"__proto__": value` entry in a literal sets the prototype instead of creating a key. It is written as the computed
    key `["__proto__"]: value`, which creates a normal own property, so the object equals what JSON.parse would produce.
    In pretty-printed JSON a line that starts with a quoted key and a colon can only be a key, never string content.
*/
function jsLiteral(body: unknown): string {
  return toJson(body)
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")
    .replace(/^(\s*)"__proto__":/gm, '$1["__proto__"]:');
}

export function toJavaScript(origin: string, body: unknown): string {
  return [
    ...note("//"),
    `const payload = ${jsLiteral(body)};`,
    ``,
    `const res = await fetch(${JSON.stringify(endpoint(origin))}, {`,
    `  method: "POST",`,
    `  headers: { "Content-Type": "application/json" },`,
    `  body: JSON.stringify(payload),`,
    `});`,
    `const checkout = await res.json();`,
    `console.log(checkout.url);`,
  ].join("\n");
}

/**
  A double-quoted Python string. Backslash and quote are escaped, control characters become \xNN, and the Unicode line
  and paragraph separators become \uXXXX. Everything else, including non-ASCII text and emoji, stays literal (the file is
  UTF-8, which is Python 3's default source encoding). A lone surrogate cannot be written literally, so it becomes \uXXXX,
  which Python reads as the same code point the JavaScript string held.
*/
function pyString(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const ch = s[i]!;
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 0x20 || code === 0x7f) out += `\\x${code.toString(16).padStart(2, "0")}`;
    else if (code === 0x2028 || code === 0x2029) out += `\\u${code.toString(16)}`;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length && s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff) {
      out += ch + s[++i]!; // a valid pair is one character
    } else if (code >= 0xd800 && code <= 0xdfff) out += `\\u${code.toString(16)}`;
    else out += ch;
  }
  return out + '"';
}

/** A Python literal laid out like JSON.stringify(value, null, 2): one key or item per line, two-space indent. */
function pyLiteral(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "None";
  if (typeof value === "string") return pyString(value);
  const pad = "  ".repeat(depth + 1);
  const close = "  ".repeat(depth);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((v) => pad + pyLiteral(v, depth + 1)).join(",\n")}\n${close}]`;
  }
  // Like JSON.stringify, leave out keys whose value is undefined.
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return "{}";
  return `{\n${entries.map(([k, v]) => `${pad}${pyString(k)}: ${pyLiteral(v, depth + 1)}`).join(",\n")}\n${close}}`;
}

export function toPython(origin: string, body: unknown): string {
  return [
    ...note("#"),
    `import requests`,
    ``,
    `payload = ${pyLiteral(body)}`,
    ``,
    `response = requests.post(${pyString(endpoint(origin))}, json=payload)`,
    `print(response.json()["url"])`,
  ].join("\n");
}
