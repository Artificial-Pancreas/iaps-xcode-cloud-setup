// Bundles src/ into one script and writes docs/: the guide page with the bookmark, and the signed shortcut.
// Usage: node build.mjs [--resign]
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { minify, minifyCss } from "./minify.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const file = (...p) => path.join(ROOT, ...p);

// Dependencies first. Top-level names must be unique across all of them.
const MODULES = ["config", "report", "plan", "apple", "github", "flow", "form", "main"];
export const SHORTCUT_NAME = "iAPS Xcode Cloud";
export const SHORTCUT_FILE = "iAPS-Xcode-Cloud.shortcut";
const VERSION_MARK = "%%VERSION%%";
const OWNER_MARK = "%%OWNER%%";
// No source gives a browser's real limit for bookmarks; this is only a warning level.
const BOOKMARK_WARNING = 64000;

/* ---- script ---- */

// Removes imports, "export", whole-line comments, indentation, and line breaks after { ( [ , ; and before } ) ].
// Those breaks carry no meaning in code, and in the style sheet text they are only spacing.
function strip(source) {
  return source
    .replace(/^import [\s\S]*?;\n/gm, "")
    .replace(/^export /gm, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//") && !/^\/\*.*\*\/$/.test(l))
    .join("\n")
    .replace(/([{(\[,;])\n/g, "$1")
    .replace(/\n([})\]])/g, "$1");
}

export function bundle() {
  const names = new Set();
  const parts = MODULES.map((m) => {
    const source = readFileSync(file("src", `${m}.js`), "utf8");
    for (const [, name] of source.matchAll(/^(?:export )?(?:async )?(?:const|let|function|class) (\w+)/gm)) {
      if (names.has(name)) throw new Error(`The name ${name} is used at the top level of two files.`);
      names.add(name);
    }
    return strip(source);
  });
  const js = parts.join("\n");
  if (js.split(VERSION_MARK).length !== 2) throw new Error("The version mark must occur exactly once.");
  return js.replace(VERSION_MARK, version(js));
}

// The number from package.json and a short hash of the script, so that two builds can be told apart.
function version(js) {
  const { version: number } = JSON.parse(readFileSync(file("package.json"), "utf8"));
  return `${number} (${createHash("sha256").update(js).digest("hex").slice(0, 7)})`;
}

export const toolVersion = () => /version: "(\d[^"]*)"/.exec(bundle())[1];

const withOwner = (js, owner) => {
  if (js.split(OWNER_MARK).length !== 2) throw new Error("The owner mark must occur exactly once.");
  return js.replace(OWNER_MARK, () => owner);
};

export const plainBookmarkScript = () => `(()=>{"use strict";\n${withOwner(bundle(), "")}\nstart();})();void 0`;

export function bookmarkScript() {
  const js = plainBookmarkScript();
  const css = /const CSS = `([^`$]*)`/.exec(js);
  if (!css) throw new Error("The style sheet was not found.");
  return minify(js.replace(css[1], () => minifyCss(css[1])));
}

// Shortcuts waits for completion(), so it is called even if the form fails to open.
export const shortcutScript = () =>
  `(()=>{"use strict";\n${withOwner(bundle(), "\uFFFC")}\ntry{start();}catch(e){alert("The form could not be opened: "+e);}finally{completion();}})();`;

export const bookmarkAddress = () =>
  "javascript:" + bookmarkScript().replace(/[%#\n\r\t]|[^\x00-\x7F]+/g, encodeURIComponent);

/* ---- shortcut ---- */

const NAME_ID = "5B0D1D0E-6A55-4B0A-9C0B-0C6B7C1F2A01";
const CLEAN_ID = "5B0D1D0E-6A55-4B0A-9C0B-0C6B7C1F2A02";
const output = (OutputUUID, OutputName) => ({ OutputUUID, OutputName, Type: "ActionOutput" });
const textWith = (string, reference) => ({
  Value: { string, attachmentsByRange: { [`{${string.indexOf("\uFFFC")}, 1}`]: reference } },
  WFSerializationType: "WFTextTokenString"
});

export function shortcut() {
  const action = (name, WFWorkflowActionParameters) => ({ WFWorkflowActionIdentifier: `is.workflow.actions.${name}`, WFWorkflowActionParameters });
  return {
    WFWorkflowName: SHORTCUT_NAME,
    WFWorkflowActions: [
      action("gettext", { UUID: NAME_ID, WFTextActionText: "" }),
      // The name goes into a script, so only characters that are harmless there are kept.
      action("text.replace", {
        UUID: CLEAN_ID,
        WFInput: textWith("\uFFFC", output(NAME_ID, "Text")),
        WFReplaceTextFind: "[^A-Za-z0-9_./:@-]",
        WFReplaceTextReplace: "",
        WFReplaceTextRegularExpression: true
      }),
      action("runjavascriptonwebpage", {
        WFJavaScript: textWith(shortcutScript(), output(CLEAN_ID, "Updated Text")),
        WFInput: { Value: { Type: "ExtensionInput" }, WFSerializationType: "WFTextTokenAttachment" }
      })
    ],
    WFWorkflowImportQuestions: [
      { ActionIndex: 0, Category: "Parameter", ParameterKey: "WFTextActionText", DefaultValue: "", Text: "Your GitHub user name (the owner of your iAPS fork)" }
    ],
    WFWorkflowTypes: ["ActionExtension"],
    WFWorkflowInputContentItemClasses: ["WFSafariWebPageContentItem"],
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowNoInputBehavior: {
      Name: "WFWorkflowNoInputBehaviorShowError",
      Parameters: { Error: "Open appstoreconnect.apple.com in Safari, sign in, tap the share button and pick this shortcut there." }
    },
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowClientVersion: "2600.0",
    WFWorkflowIcon: { WFWorkflowIconStartColor: 463140863, WFWorkflowIconGlyphNumber: 59511 }
  };
}

const escapeXml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function plist(value) {
  const write = (v) => {
    if (typeof v === "string") return `<string>${escapeXml(v)}</string>`;
    if (typeof v === "boolean") return v ? "<true/>" : "<false/>";
    if (Number.isInteger(v)) return `<integer>${v}</integer>`;
    if (Array.isArray(v)) return `<array>${v.map(write).join("")}</array>`;
    return `<dict>${Object.entries(v).map(([k, x]) => `<key>${escapeXml(k)}</key>${write(x)}`).join("")}</dict>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${write(value)}</plist>\n`;
}

export const shortcutHash = () => createHash("sha256").update(plist(shortcut())).digest("hex");

const run = (command, args) => execFileSync(command, args, { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] });

// Opens the signed file and compares its script with ours.
export function readSigned(signed) {
  mkdirSync(file("build"), { recursive: true });
  const dir = mkdtempSync(file("build", "check-"));
  try {
    const data = readFileSync(signed);
    const size = data.readUInt32LE(8);
    writeFileSync(path.join(dir, "auth.plist"), data.subarray(12, 12 + size));
    const der = run("/usr/bin/plutil", ["-extract", "SigningCertificateChain.0", "raw", "-o", "-", path.join(dir, "auth.plist")]);
    const key = new X509Certificate(Buffer.from(der, "base64")).publicKey.export({ type: "spki", format: "pem" });
    writeFileSync(path.join(dir, "key.pem"), key);
    run("/usr/bin/aea", ["decrypt", "-i", signed, "-o", path.join(dir, "content.aar"), "-sign-pub", path.join(dir, "key.pem")]);
    mkdirSync(path.join(dir, "content"));
    run("/usr/bin/aa", ["extract", "-i", path.join(dir, "content.aar"), "-d", path.join(dir, "content")]);
    const inner = path.join(dir, "content", "Shortcut.wflow");
    const get = (key) => run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", inner]);
    return {
      script: get("WFWorkflowActions.2.WFWorkflowActionParameters.WFJavaScript.Value.string").replace(/\n$/, ""),
      question: get("WFWorkflowImportQuestions.0.ParameterKey").trim(),
      actions: Number(get("WFWorkflowActions"))
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function sign(resign) {
  const signed = file("docs", SHORTCUT_FILE);
  const hashFile = file("docs", "shortcut.sha256");
  const hash = shortcutHash();
  // Every signing gives a different file, so an unchanged shortcut is not signed again.
  if (!resign && existsSync(signed) && existsSync(hashFile) && readFileSync(hashFile, "utf8").trim() === hash) return "unchanged";

  mkdirSync(file("build"), { recursive: true });
  const unsigned = file("build", "unsigned.shortcut");
  const fresh = file("build", SHORTCUT_FILE);
  rmSync(fresh, { force: true });
  writeFileSync(unsigned, plist(shortcut()));
  try {
    run("/usr/bin/plutil", ["-lint", unsigned]);
    run("/usr/bin/shortcuts", ["sign", "--mode", "anyone", "--input", unsigned, "--output", fresh]);
    const inside = readSigned(fresh);
    if (inside.script !== shortcutScript() || inside.actions !== 3 || inside.question !== "WFTextActionText") throw new Error("The signed file does not hold what was signed.");
  } catch (e) {
    rmSync(signed, { force: true });
    rmSync(hashFile, { force: true });
    console.error(`\nTHE SHORTCUT WAS NOT SIGNED. The guide page says it is not available.\nUnsigned file: ${unsigned}\n${e.stderr || e.message}\n`);
    process.exitCode = 1;
    return "failed";
  }
  writeFileSync(signed, readFileSync(fresh));
  writeFileSync(hashFile, `${hash}\n`);
  return "signed";
}

/* ---- guide ---- */

const escapeAttribute = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function guide(hasShortcut) {
  const button = hasShortcut
    ? `<a class="big" href="${SHORTCUT_FILE}">Get the shortcut</a>`
    : `<div class="note warn">The shortcut is not available yet. Use the bookmark below.</div>`;
  return readFileSync(file("src", "guide.html"), "utf8")
    .replace("<!--SHORTCUT-->", () => button)
    .replace("<!--VERSION-->", () => toolVersion())
    .replace("<!--BOOKMARK-->", () => `<a class="big" id="bookmark" href="${escapeAttribute(bookmarkAddress())}">iAPS Xcode Cloud</a>`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(file("docs"), { recursive: true });
  const result = sign(process.argv.includes("--resign"));
  writeFileSync(file("docs", "index.html"), guide(result !== "failed"));
  const size = bookmarkAddress().length;
  console.log(`Shortcut: ${result}. Bookmark: ${size} characters.`);
  if (size > BOOKMARK_WARNING) console.warn(`The bookmark is longer than ${BOOKMARK_WARNING} characters; some browsers may refuse it.`);
}
