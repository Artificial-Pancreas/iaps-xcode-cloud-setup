// Shortens a script. Comments, spaces and line breaks that carry no meaning are dropped, names that are
// certainly only variables get short ones, and characters outside ASCII are written as \uXXXX. Used for
// the bookmark only. It covers the JavaScript used in src/, not the whole language.

const WORD = /[\w$]/;
// A slash after one of these starts a regular expression; after anything else it divides.
const BEFORE_REGEX = /(^|[(,=:[!&|?{};+\-*%~^<>]|\b(return|typeof|case|in|of|await|throw|new|void|delete))$/;

function endOfQuoted(js, i) {
  const quote = js[i];
  for (let k = i + 1; k < js.length; k++) {
    if (js[k] === "\\") k++;
    else if (js[k] === quote) return k + 1;
  }
  throw new Error("A string has no end.");
}

function endOfRegex(js, i) {
  let inClass = false;
  for (let k = i + 1; k < js.length && js[k] !== "\n"; k++) {
    if (js[k] === "\\") k++;
    else if (js[k] === "[") inClass = true;
    else if (js[k] === "]") inClass = false;
    else if (js[k] === "/" && !inClass) {
      k++;
      while (WORD.test(js[k] ?? "")) k++;
      return k;
    }
  }
  throw new Error("A regular expression has no end.");
}

// Splits code into [{ text, space }], where `space` is what stood before the token: "", " " or a
// line break. Strings and regular expressions are kept as they are. A template is one token with `parts`:
// its texts, and a list of tokens for each expression in it.
export function tokens(js, from = 0, untilBrace = false) {
  const list = [];
  let i = from;
  let space = "";
  let depth = 0;
  const push = (end) => {
    list.push({ text: js.slice(i, end), space });
    i = end;
    space = "";
  };
  while (i < js.length) {
    const c = js[i];
    const last = list.at(-1)?.text ?? "";
    if (/\s/.test(c)) {
      if (c === "\n") space = "\n";
      else space ||= " ";
      i++;
    } else if (js.startsWith("//", i)) {
      while (i < js.length && js[i] !== "\n") i++;
    } else if (js.startsWith("/*", i)) {
      i = js.indexOf("*/", i) + 2;
      space ||= " ";
    } else if (c === '"' || c === "'") {
      push(endOfQuoted(js, i));
    } else if (c === "`") {
      const before = space;
      const parts = [""];
      i++;
      while (js[i] !== "`") {
        if (i >= js.length) throw new Error("A template has no end.");
        if (js.startsWith("${", i)) {
          const inner = tokens(js, i + 2, true);
          parts.push(inner.list, "");
          i = inner.end + 1;
        } else {
          const n = js[i] === "\\" ? 2 : 1;
          parts[parts.length - 1] += js.slice(i, i + n);
          i += n;
        }
      }
      i++;
      list.push({ text: "`", parts, space: before });
      space = "";
    } else if (c === "/" && BEFORE_REGEX.test(last)) {
      push(endOfRegex(js, i));
    } else if (WORD.test(c)) {
      let k = i;
      while (WORD.test(js[k] ?? "")) k++;
      push(k);
    } else {
      if (untilBrace && c === "}" && depth === 0) return { list, end: i };
      if (c === "{") depth++;
      if (c === "}") depth--;
      push(i + 1);
    }
  }
  if (untilBrace) throw new Error("A template expression has no end.");
  return { list, end: i };
}

// A line break may end a statement, so it goes only where the statement clearly continues or has ended.
const OPEN_END = /[{([,;=:?&|<>*%.!^~]$/;
const CONTINUES = /^[})\].,;:?=&|<>*%]/;

function join(list, names = new Map()) {
  let out = "";
  for (const token of list) {
    const { space } = token;
    const text = token.parts
      ? `\`${token.parts.map((p) => (typeof p === "string" ? p : `\${${join(p, names)}}`)).join("")}\``
      : (names.get(token.text) ?? token.text);
    if (space && out) {
      const a = out.at(-1);
      const b = text[0];
      const glues = (WORD.test(a) && WORD.test(b)) || (a === b && "+-/".includes(a));
      if (space === "\n" ? !OPEN_END.test(out) && !CONTINUES.test(text) : glues) out += space;
    }
    out += text;
  }
  return out;
}

// Short names for variables, functions and classes declared by name. A name is left alone everywhere if it
// is also seen where it could be a property, or if it means something to the browser. Because one name gets
// the same new name in all places, scopes do not matter.
const BROWSER = ["alert", "completion", "document", "localStorage", "location", "name", "navigator", "window"];

export function shortNames(list) {
  const seen = new Map();
  const declared = new Set();
  const fixed = new Set(BROWSER);
  const visit = (tokens) => {
    const open = [];
    tokens.forEach(({ text, parts }, i) => {
      if (parts) return parts.forEach((p) => typeof p !== "string" && visit(p));
      if ("([{".includes(text)) open.push(text);
      else if (")]}".includes(text)) open.pop();
      if (!/^[A-Za-z_$]/.test(text)) return;
      seen.set(text, (seen.get(text) ?? 0) + 1);
      const at = (k) => tokens[i + k]?.text;
      if (["const", "let", "function", "class"].includes(at(-1))) declared.add(text);
      const isSpread = at(-1) === "." && at(-2) === "." && at(-3) === ".";
      const isEntry = open.at(-1) === "{" && ["{", ","].includes(at(-1)) && [",", "}", ":", "=", "("].includes(at(1));
      const isMethod = ["async", "get", "set"].includes(at(-1)) && at(1) === "(";
      if ((at(-1) === "." && !isSpread) || isEntry || isMethod) fixed.add(text);
    });
  };
  visit(list);
  const gain = (n) => n.length * seen.get(n);
  const free = [...declared].filter((n) => n.length > 3 && !fixed.has(n) && !(n in globalThis)).sort((a, b) => gain(b) - gain(a));
  if ([...seen.keys()].some((n) => n.startsWith("$"))) throw new Error("Names starting with $ are taken by the short names.");
  return new Map(free.map((n, i) => [n, `$${i.toString(36)}`]));
}

export const asciiOnly = (js) => js.replace(/[^\x00-\x7F]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

export const minifyCss = (css) => css.replace(/\s+/g, " ").replace(/ ?([{};,]) ?/g, "$1").replace(/: /g, ":").replace(/;}/g, "}").trim();

export function minify(js) {
  const { list } = tokens(js);
  return asciiOnly(join(list, shortNames(list)));
}
