export type Language = "json" | "shell" | "javascript" | "python";
export type TokenKind = "plain" | "string" | "number" | "keyword" | "key" | "comment" | "punct";
export type Token = { text: string; kind: TokenKind };

type CodeLanguage = Exclude<Language, "shell">;

const KEYWORDS: Record<CodeLanguage, ReadonlySet<string>> = {
  json: new Set(["true", "false", "null"]),
  javascript: new Set(["const", "await", "true", "false", "null"]),
  python: new Set(["import", "True", "False", "None"]),
};
const COMMENT: Record<CodeLanguage, string | null> = { json: null, javascript: "//", python: "#" };

const SPACE = /\s+/y;
const NUMBER = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WORD = /[A-Za-z_$][\w$]*/y;
const PUNCT = "{}[](),:;.=";
/** Anything the rules below have no name for, taken a run at a time. */
const OTHER = /[^\s"'{}[\](),:;.=\w$#/-]+/y;
/** In the shell, outside the quoted body: a run of anything but space and quotes. */
const SHELL_WORD = /[^\s"']+/y;

function match(pattern: RegExp, text: string, at: number): string | null {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? null;
}

/** Where a double-quoted string that opens at `from` ends: past its closing quote, or the end of the line. */
function stringEnd(line: string, from: number): number {
  let i = from + 1;
  while (i < line.length) {
    if (line[i] === "\\") i += 2;
    else if (line[i++] === '"') return i;
  }
  return line.length;
}

const colonFollows = (line: string, at: number) => /^\s*:/.test(line.slice(at, at + 8));

/**
  One line of JSON, JavaScript or Python from `from` on, appended to `out`. These are the snippets' own lines: a
  string never runs over a line end. With `untilQuote` the scan stops at a single quote outside a string (the
  end of a shell's quoted body) and says where; otherwise it runs to the end of the line.
*/
function scanCode(line: string, from: number, language: CodeLanguage, out: Token[], untilQuote = false): number {
  const comment = COMMENT[language];
  let i = from;
  while (i < line.length) {
    const ch = line[i]!;
    let text: string | null;
    if (untilQuote && ch === "'") return i;
    if ((text = match(SPACE, line, i))) out.push({ text, kind: "plain" });
    else if (comment && line.startsWith(comment, i)) out.push({ text: (text = line.slice(i)), kind: "comment" });
    else if (ch === '"') {
      const end = stringEnd(line, i);
      out.push({ text: (text = line.slice(i, end)), kind: colonFollows(line, end) ? "key" : "string" });
    } else if ((text = match(NUMBER, line, i))) out.push({ text, kind: "number" });
    else if ((text = match(WORD, line, i))) {
      const bareKey = language === "javascript" && colonFollows(line, i + text.length);
      out.push({ text, kind: KEYWORDS[language].has(text) ? "keyword" : bareKey ? "key" : "plain" });
    } else if (PUNCT.includes(ch)) out.push({ text: (text = ch), kind: "punct" });
    else out.push({ text: (text = match(OTHER, line, i) ?? ch), kind: "plain" });
    i += text.length;
  }
  return i;
}

/** Where a single-quoted shell word that opens at `from` ends. The shell writes a quote inside one as '\'', which is still the same word. */
function shellQuoteEnd(line: string, from: number): number {
  let i = from + 1;
  while (i < line.length) {
    if (line[i] !== "'") i++;
    else if (line.startsWith("'\\''", i)) i += 4;
    else return i + 1;
  }
  return line.length;
}

/** The flags whose next word is the request body. */
const DATA_FLAGS: ReadonlySet<string> = new Set(["-d", "--data"]);

/**
  A curl command. It is words: the command, flags, quoted strings (the URL, a header), the line-continuing
  backslash. The one word that is not a plain string is the quoted word after -d or --data: that is the JSON
  body, colored as JSON until the quote that closes it, however many lines later. An apostrophe in the JSON
  is written '\'' by the shell, and always sits inside a JSON string, where the scan reads it as part of the
  string, so it never looks like the end of the body.
*/
function shell(lines: string[]): Token[][] {
  let inBody = false;
  // The last word was -d or --data, so a quote that opens now opens the body.
  let bodyNext = false;
  return lines.map((line) => {
    const out: Token[] = [];
    let i = 0;
    if (!inBody && line.trimStart().startsWith("#")) return [{ text: line, kind: "comment" as const }];
    while (i < line.length) {
      if (inBody) {
        i = scanCode(line, i, "json", out, true);
        if (i < line.length) { out.push({ text: "'", kind: "punct" }); i++; inBody = false; }
        continue;
      }
      const ch = line[i]!;
      let text: string | null;
      if ((text = match(SPACE, line, i))) {
        out.push({ text, kind: "plain" });
        i += text.length;
        continue;
      }
      if (ch === "'" && bodyNext) { out.push({ text: (text = ch), kind: "punct" }); inBody = true; }
      else if (ch === "'") out.push({ text: (text = line.slice(i, shellQuoteEnd(line, i))), kind: "string" });
      else if (ch === '"') out.push({ text: (text = line.slice(i, stringEnd(line, i))), kind: "string" });
      else {
        text = match(SHELL_WORD, line, i) ?? ch;
        out.push({ text, kind: text === "\\" ? "punct" : text === "curl" ? "keyword" : text.startsWith("-") ? "key" : "plain" });
      }
      // A line-continuing backslash is not a word: -d followed by a line break still takes the next word.
      if (text !== "\\") bodyNext = DATA_FLAGS.has(text);
      i += text.length;
    }
    return out;
  });
}

/**
  Colors for the request snippets: a small tokenizer for the code this app writes, not a parser for the four
  languages. One array of tokens per line, and joining every token's text, line by line, gives back the input.
*/
export function tokenize(code: string, language: Language): Token[][] {
  const lines = code.split("\n");
  if (language === "shell") return shell(lines);
  return lines.map((line) => {
    const out: Token[] = [];
    scanCode(line, 0, language, out);
    return out;
  });
}
