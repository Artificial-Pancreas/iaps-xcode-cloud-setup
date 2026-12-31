// The text behind "Copy details": what was asked, what came back, with private values masked.
// Values are masked when they are recorded, so nothing private is kept for later.

const MASKED = "<masked>";
const maskId = (v) => (String(v).length > 8 ? `…${String(v).slice(-4)}` : "<id>");
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PRIVATE_KEY = /token|secret|passw|signature|credential|cookie|session|authorization|nonce|jwt|key$|^(first|last|full)_?name$|^team_?name$/i;
const ID_KEY = /(^|_)(id|uuid|guid)s?$|[a-z](Id|ID|Uuid|UUID)s?$/;
const SECRET_WORD = /[A-Za-z0-9_+=-]{20,}/g;

// known: { ids, names, keep }: team ids and team names to mask, public GitHub names to leave readable.
export function maskText(text, known) {
  let t = String(text)
    .replace(/(\/\/)[^/\s"'@]+@/g, `$1${MASKED}@`)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
    .replace(/([?&][^=&#\s"']+=)[^&#\s"']*/g, `$1${MASKED}`)
    .replace(/(:\/\/[^\s"'#]*)#[^\s"']*/g, `$1#${MASKED}`);
  for (const id of known.ids) if (id) t = t.replace(new RegExp(escapeRegExp(id), "gi"), maskId(id));
  for (const name of known.names) {
    if (name && !isKept(name, known)) t = t.replace(new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(name)}(?![A-Za-z0-9])`, "gi"), "<team name>");
  }
  return t
    .replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, maskId)
    .replace(SECRET_WORD, (w) => {
      const mixed = /\d/.test(w) || /[a-z][A-Z]/.test(w) || !/[_-]/.test(w);
      return mixed && !isKept(w, known) ? MASKED : w;
    })
    .replace(/\b(?=[A-Z]*\d)(?=\d*[A-Z])[A-Z0-9]{10}\b/g, (w) => (isKept(w, known) ? w : maskId(w)))
    .replace(/(?<![\w-])\d{7,}(?![\w-])/g, maskId);
}

const isKept = (word, known) => known.keep.some((k) => k && k.toLowerCase() === word.toLowerCase());

const describe = (v) => {
  if (Array.isArray(v)) return `<list of ${v.length}>`;
  if (v && typeof v === "object") return `<object with ${Object.keys(v).join(", ") || "nothing"}>`;
  return v === null ? null : `<${typeof v}>`;
};

export function maskJson(value, known, key = "") {
  if (key === "repo_handle") return describe(value);
  if (Array.isArray(value)) return value.map((v) => maskJson(v, known, key));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [maskText(k, known), maskJson(v, known, k)]));
  }
  if (value === null || typeof value === "boolean" || value === "") return value;
  if (PRIVATE_KEY.test(key)) return MASKED;
  if (ID_KEY.test(key)) return maskId(value);
  const text = maskText(value, known);
  return text === String(value) ? value : text;
}

export function maskAnswer(raw, known) {
  if (!raw || !raw.trim()) return "(empty)";
  try {
    return JSON.stringify(maskJson(JSON.parse(raw), known)).slice(0, 4000);
  } catch {
    return `(not JSON, ${raw.length} characters)`;
  }
}

const READABLE_QUERY = ["limit", "sort", "include_deleted", "next_build_number", "git_clone_url", "desired_permissions", "provider"];

// Only the fixed words of our own paths stay readable; every other part is taken for an id.
export function maskPath(path, words, known) {
  const [place, query] = path.split("?");
  const parts = place.split("/").map((p) => (p === "" || words.has(p) ? p : maskId(decodeURIComponent(p))));
  if (!query) return parts.join("/");
  const values = [...new URLSearchParams(query)].map(([k, v]) => `${k}=${READABLE_QUERY.includes(k) ? maskText(v, known) : maskId(v)}`);
  return `${parts.join("/")}?${values.join("&")}`;
}

const ANSWER_WANTED = /\/(scm-[^/?]*|connection-v2|onboarding-preflight-v2|onboard-target)([/?]|$)/;

export function createJournal(words) {
  const known = { ids: [], names: [], keep: [] };
  const lines = [];
  const add = (line) => {
    lines.push(line);
    if (lines.length > 300) lines.shift();
  };
  return {
    know(more) {
      for (const [k, list] of Object.entries(more)) known[k] = [...new Set([...known[k], ...list])];
    },
    note: (text) => add(`* ${maskText(text, known)}`),
    // One finished Apple call: { method, path, status, raw, failed, write }.
    call({ method, path, status, raw, failed, write }) {
      add(`${method} ${maskPath(path, words, known)} -> ${status === null ? "no answer" : `HTTP ${status}`}`);
      if (status !== null && (ANSWER_WANTED.test(path) || (write && failed))) add(`    ${maskAnswer(raw, known)}`);
    },
    text: ({ version, date, browser }) =>
      [`iAPS Xcode Cloud setup tool ${version}`, `Date: ${date}`, `Browser: ${browser}`, "", ...lines].join("\n")
  };
}
