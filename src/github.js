import { CONFIG } from "./config.js";
import { withTimeout } from "./apple.js";
import { orderCarriers } from "./plan.js";

// Public GitHub API without sign-in. Every answer is true, false or null for "GitHub did not say";
// Apple's page may block these calls, and GitHub limits them per hour.

export function createGitHub({ fetch, timeoutMs = 15000 }) {
  let why = null;

  async function ask(path, accept = "application/vnd.github+json") {
    try {
      const [res, raw] = await withTimeout(timeoutMs, async (signal) => {
        const r = await fetch(`https://api.github.com/${path}`, {
          method: "GET",
          signal,
          credentials: "omit",
          cache: "no-store",
          headers: { Accept: accept }
        });
        return [r, await r.text()];
      });
      if (res.status === 200) return { found: true, raw };
      if (res.status === 404) return { found: false };
      why = `HTTP ${res.status}${res.status === 403 || res.status === 429 ? ", probably too many requests this hour" : ""}`;
    } catch (e) {
      why = String(e?.message ?? e);
    }
    return { found: null };
  }

  async function askJson(path, isValid) {
    const r = await ask(path);
    if (!r.found) return r;
    try {
      const json = JSON.parse(r.raw);
      if (isValid(json)) return { found: true, json };
    } catch {
      // Handled as an unclear answer below.
    }
    why = "an answer in an unexpected form";
    return { found: null };
  }

  const repo = (owner) => `repos/${encodeURIComponent(owner)}/${CONFIG.repo}`;

  // GitHub follows old names of renamed accounts, repositories and branches, so names are compared.
  async function hasRepository(owner) {
    const r = await askJson(repo(owner), (j) => typeof j?.full_name === "string");
    return r.found ? r.json.full_name.toLowerCase() === `${owner}/${CONFIG.repo}`.toLowerCase() : r.found;
  }

  async function hasBranch(owner, branch) {
    const r = await askJson(`${repo(owner)}/branches/${encodeURIComponent(branch)}`, (j) => typeof j?.name === "string");
    return r.found ? r.json.name === branch : r.found;
  }

  const hasScript = async (owner, branch) =>
    (await ask(`${repo(owner)}/contents/${CONFIG.scriptPath}?ref=${encodeURIComponent(branch)}`, "application/vnd.github.raw+json")).found;

  // The name of a branch with the build script, false if there is none, null if not known.
  async function findCarrier(owner, except) {
    const names = [];
    let complete = false;
    for (let page = 1; page <= 3 && !complete; page++) {
      const r = await askJson(
        `${repo(owner)}/branches?per_page=100&page=${page}`,
        (j) => Array.isArray(j) && j.every((b) => typeof b?.name === "string")
      );
      if (!r.found) return null;
      names.push(...r.json.map((b) => b.name));
      complete = r.json.length < 100;
    }
    const candidates = orderCarriers(names).filter((n) => n !== except);
    for (const name of candidates.slice(0, CONFIG.maxCarrierLookups)) {
      const has = await hasScript(owner, name);
      if (has === null) return null;
      if (has) return name;
    }
    if (complete && candidates.length <= CONFIG.maxCarrierLookups) return false;
    why = "your fork has too many branches to look through";
    return null;
  }

  // Asks only as much as the plan needs. The result is the input of planBranch.
  async function branchFacts(owner, branch) {
    why = null;
    const facts = { owner, branch, fork: await hasRepository(owner), forkHasBranch: null, branchHasScript: null, upstreamHasBranch: null, carrier: null };
    const done = () => ({ ...facts, why });
    if (!facts.fork) return done();
    facts.forkHasBranch = await hasBranch(owner, branch);
    if (facts.forkHasBranch === null) return done();
    if (facts.forkHasBranch) {
      facts.branchHasScript = await hasScript(owner, branch);
      if (facts.branchHasScript !== false) return done();
    } else {
      facts.upstreamHasBranch = await hasBranch(CONFIG.upstreamOwner, branch);
      if (!facts.upstreamHasBranch) return done();
    }
    facts.carrier = await findCarrier(owner, branch);
    return done();
  }

  // "user", "organization", or null when GitHub does not say.
  async function ownerKind(owner) {
    const r = await askJson(`users/${encodeURIComponent(owner)}`, (j) => typeof j?.type === "string");
    return r.found ? ({ User: "user", Organization: "organization" }[r.json.type] ?? null) : null;
  }

  return { branchFacts, ownerKind };
}
