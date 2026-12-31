import { CONFIG } from "./config.js";

// Client for the undocumented calls in apple-calls.md. Certainty marks and sources are there.

const BASE = `https://${CONFIG.appleHost}`;
const id = encodeURIComponent;

// Every Apple path is here, because Apple raises the version suffixes over time.
const PATHS = {
  teams: () => "/ci/api/teams-v2",
  session: () => "/olympus/v1/session",
  findApp: (t, bundle) => `/ci/api/teams/${id(t)}/apps/find?bundle_id=${id(bundle)}`,
  irisApps: (bundle) => `/iris/v1/apps?filter[bundleId]=${id(bundle)}&limit=50`,
  irisBuilds: (app) => `/iris/v1/builds?filter[app]=${id(app)}&sort=-uploadedDate&limit=200`,
  irisGroups: (app) => `/iris/v1/betaGroups?filter[app]=${id(app)}&limit=50`,
  products: (t) => `/ci/api/teams/${id(t)}/products-v5?limit=100`,
  workflows: (t, p) => `/ci/api/teams/${id(t)}/products/${id(p)}/workflows-v15?limit=100&include_deleted=false`,
  workflow: (t, p, w) => `/ci/api/teams/${id(t)}/products/${id(p)}/workflows-v15/${id(w)}`,
  repositories: (t) => `/ci/api/teams/${id(t)}/setup-flow/scm-repositories`,
  providers: (t, query) => `/ci/api/teams/${id(t)}/setup-flow/scm-providers?${query}`,
  preflight: (t) => `/ci/api/teams/${id(t)}/onboarding-preflight-v2`,
  codeServices: (t) => `/ci/api/teams/${id(t)}/scm-providers-v2`,
  codeService: (t, s) => `/ci/api/teams/${id(t)}/scm-providers/${id(s)}/connection-v2`,
  onboard: (t) => `/ci/api/teams/${id(t)}/onboard-target`,
  productRepos: (t, p) => `/ci/api/teams/${id(t)}/products/${id(p)}/repos-v2`,
  options: (t) => `/ci/api/teams/${id(t)}/configuration-options-v9`,
  link: (t, p) => `/ci/api/teams/${id(t)}/targets/${id(p)}/distribution-setup`,
  number: (t, p) => `/ci/api/teams/${id(t)}/products/${id(p)}/next-build-number`,
  build: (t, p, b) => `/ci/api/teams/${id(t)}/products/${id(p)}/builds/${id(b)}`
};

// The fixed words of all paths. Anything else in a path is an id.
export const PATH_WORDS = new Set(
  Object.values(PATHS).flatMap((make) => make("@", "@", "@").split("?")[0].split("/")).filter((w) => w && w !== "%40")
);

// Everything that is not a GET changes something, except these two questions sent as POST.
export function isWrite(method, path) {
  if (method === "GET") return false;
  return !(method === "POST" && /\/(setup-flow\/scm-repositories|onboarding-preflight-v2)$/.test(path));
}

// Stops the work. Carries what the user needs to see.
export class StopError extends Error {
  constructor(message, { status = null, excerpt = "", appleMessage = null, maybeApplied = false } = {}) {
    super(message);
    this.name = "StopError";
    this.status = status;
    this.excerpt = String(excerpt).slice(0, 400);
    this.appleMessage = appleMessage;
    this.maybeApplied = maybeApplied;
    // Steps finished before this one, when the error came from a series of steps.
    this.stepsDone = null;
  }
}

// The text Apple means for people, if the answer has one. Seen as `message` in CI errors.
export function messageIn(raw) {
  try {
    const { message } = JSON.parse(raw);
    return typeof message === "string" && message ? message : null;
  } catch {
    return null;
  }
}

// Apple can refuse the fork here although it gave a handle and the preflight had no issues.
export const isRightsRefusal = (message) => /admin/i.test(message ?? "") && /permission/i.test(message) && /repositor/i.test(message);

// Fails on time even if the request itself never settles.
export function withTimeout(ms, start) {
  const abort = new AbortController();
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`no answer within ${ms / 1000} seconds`));
      abort.abort();
    }, ms);
  });
  return Promise.race([start(abort.signal), late]).finally(() => clearTimeout(timer));
}

const text = (v) => typeof v === "string" && v !== "";

export function createApple({ fetch, allowWrites = false, timeoutMs = 30000, record = () => {} }) {
  // Every call that was sent is reported to `record`, whatever became of it.
  async function call(what, method, path, options = {}) {
    const trace = { method, path, write: isWrite(method, path), sent: false, status: null, raw: null, failed: true };
    try {
      const r = await exchange(what, method, path, options, trace);
      trace.failed = false;
      return r;
    } finally {
      if (trace.sent) record(trace);
    }
  }

  async function exchange(what, method, path, { body, okStatuses = [], mayBeEmpty = false, limitMs = timeoutMs }, trace) {
    const write = isWrite(method, path);
    if (write && !allowWrites) throw new StopError(`Fault in this tool: tried to change something while only reading (${what}).`);

    let res;
    let raw;
    trace.sent = true;
    try {
      [res, raw] = await withTimeout(limitMs, async (signal) => {
        const r = await fetch(BASE + path, {
          method,
          signal,
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest"
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        return [r, await r.text()];
      });
    } catch (e) {
      throw new StopError(`No usable answer from Apple (${what}): ${e?.message ?? e}. You may be offline or signed out.`, { maybeApplied: write });
    }

    trace.status = res.status;
    trace.raw = raw;
    const stop = (message, maybeApplied = write) =>
      new StopError(`${message} (${what})`, { status: res.status, excerpt: raw, appleMessage: res.ok ? null : messageIn(raw), maybeApplied });
    // An ended session can answer a call with a redirect to a sign-in page.
    if (res.redirected) throw stop("Apple sent the request to another page. Reload App Store Connect, sign in and start again");
    if (okStatuses.includes(res.status)) return { status: res.status, json: null, raw, stop };
    if (res.status === 401) throw stop("You are signed out of App Store Connect. Sign in and start again", false);
    if (res.status === 403) throw stop("Apple does not allow this. Your role may not permit it, or the sign-in has run out", false);
    if (res.status === 404) throw stop("Apple does not know this address. Apple may have changed its site, and this tool needs an update", false);
    if (!res.ok) throw stop("Apple answered with an error", write && res.status >= 500);
    if (raw.trim() === "") {
      if (mayBeEmpty) return { status: res.status, json: null, stop };
      throw stop("Apple's answer was empty");
    }
    try {
      return { status: res.status, json: JSON.parse(raw), stop };
    } catch {
      throw stop("Apple's answer was not in the expected form");
    }
  }

  const need = (ok, r) => {
    if (!ok) throw r.stop("Apple's answer was not in the expected form");
  };
  const list = (r, key) => {
    need(Array.isArray(r.json?.[key]), r);
    return r.json[key];
  };
  const needWorkflow = (c, r) =>
    need(
      c && typeof c === "object" && Array.isArray(c.actions) && Array.isArray(c.post_actions) &&
        Array.isArray(c.environment_variables) && c.environment_variables.every((v) => text(v?.name)),
      r
    );

  return {
    async teams() {
      const r = await call("list of teams", "GET", PATHS.teams());
      need(Array.isArray(r.json) && r.json.every((t) => t && typeof t === "object"), r);
      const usable = r.json.filter((t) => text(t.wwdr_team_id));
      need(usable.every((t) => text(t.id)), r);
      return usable.map((t) => ({
        id: t.id,
        name: text(t.name) ? t.name : t.wwdr_team_id,
        appleId: t.wwdr_team_id,
        // Probably always equal to `id`, but that is an open question.
        providerId: text(t.public_provider_id) ? t.public_provider_id : null
      }));
    },

    async activeProvider() {
      const r = await call("current team", "GET", PATHS.session());
      need(text(r.json?.provider?.publicProviderId), r);
      return r.json.provider.publicProviderId;
    },

    async findApp(team, bundleId) {
      const r = await call("app lookup", "GET", PATHS.findApp(team, bundleId), { okStatuses: [404] });
      if (r.status === 404) return null;
      const a = r.json;
      need(text(a?.name) && text(a.primary_locale) && text(a.sku), r);
      need(a.bundle_id === undefined || a.bundle_id === bundleId, r);
      return { name: a.name, bundleId, locale: a.primary_locale, sku: a.sku };
    },

    async appStoreId(bundleId) {
      const r = await call("app number", "GET", PATHS.irisApps(bundleId));
      const app = list(r, "data").find((a) => a?.attributes?.bundleId === bundleId);
      if (!app) return null;
      need(text(app.id), r);
      return app.id;
    },

    // Apple shows the newest 200 uploads; an older, higher number would not be seen.
    async buildVersions(appId, isReadable) {
      const r = await call("TestFlight builds", "GET", PATHS.irisBuilds(appId));
      const versions = list(r, "data").map((b) => b?.attributes?.version);
      need(isReadable(versions), r);
      return versions;
    },

    async internalGroups(appId) {
      const r = await call("TestFlight groups", "GET", PATHS.irisGroups(appId));
      const groups = list(r, "data");
      need(groups.every((g) => text(g?.id) && g.attributes && typeof g.attributes.isInternalGroup === "boolean"), r);
      return groups
        .filter((g) => g.attributes.isInternalGroup)
        .map((g) => ({ id: g.id, name: g.attributes.name || g.id, allBuilds: g.attributes.hasAccessToAllBuilds === true }));
    },

    async products(team) {
      const r = await call("Xcode Cloud products", "GET", PATHS.products(team));
      const items = list(r, "items");
      need(items.every((p) => text(p?.id)), r);
      return items;
    },

    async workflows(team, product) {
      const r = await call("workflows", "GET", PATHS.workflows(team, product));
      const items = list(r, "items");
      need(items.every((w) => text(w?.id) && text(w.content?.name)), r);
      return items.map((w) => ({ id: w.id, name: w.content.name }));
    },

    async workflow(team, product, workflow) {
      const r = await call("workflow", "GET", PATHS.workflow(team, product, workflow));
      needWorkflow(r.json?.content, r);
      return r.json.content;
    },

    // The sources disagree on which errors mean "not connected". Refusals of the request itself
    // are taken as that; sign-in, permission and server faults stop the work.
    async repository(team, cloneUrl) {
      const r = await call("GitHub connection", "POST", PATHS.repositories(team), {
        body: { repositories: [{ git_clone_url: cloneUrl, desired_permissions: "admin" }] },
        okStatuses: [400, 404, 409, 422]
      });
      if (r.json === null) return { handle: null, provider: null, detail: `HTTP ${r.status} ${messageIn(r.raw) ?? r.raw.slice(0, 200)}`.trim() };
      need(Array.isArray(r.json) && r.json.length <= 1, r);
      const entry = r.json[0] ?? {};
      const error = entry.error;
      return {
        handle: entry.repo_handle ?? null,
        provider: text(entry.provider) ? entry.provider : null,
        detail: error ? (text(error) ? error : JSON.stringify(error)).slice(0, 200) : null
      };
    },

    // { state, address }: the state Apple names, and the page to open if there is one.
    async connectPage(team, cloneUrl, provider) {
      const query = new URLSearchParams({
        git_clone_url: cloneUrl,
        // The sources use different values here; this one is reported to work.
        redirectAfterSuccessUri: `${BASE}/apps`,
        desired_permissions: "admin"
      });
      if (provider) query.set("provider", provider);
      const r = await call("GitHub connection page", "GET", PATHS.providers(team, query));
      need(r.json && typeof r.json === "object" && !Array.isArray(r.json), r);
      const address = r.json.web_url || r.json.info_url || null;
      need(address === null || (text(address) && /^(https:\/\/|\/)/.test(address)), r);
      return { state: text(r.json.state) ? r.json.state : null, address: address?.startsWith("/") ? BASE + address : address };
    },

    // What Apple knows about GitHub for this team and user. One source only, and nothing depends on
    // it, so a failure is described in the result and never thrown.
    async gitHubLink(team) {
      const why = (e) => (e.status === null ? "no answer" : `HTTP ${e.status}${e.status === 200 ? ", unexpected form" : ""}`);
      const flag = (v) => (typeof v === "boolean" ? v : null);
      const limitMs = Math.min(timeoutMs, 10000);
      const link = { problem: null, registered: null, connected: null, username: null, status: null, statusProblem: null };
      let entry;
      try {
        const r = await call("code services", "GET", PATHS.codeServices(team), { limitMs });
        need(Array.isArray(r.json) && r.json.every((s) => s && typeof s === "object"), r);
        const found = r.json.filter((s) => /^git_?hub$/i.test(s.provider ?? ""));
        entry = found.find((s) => s.is_user_connected === true) ?? found[0];
      } catch (e) {
        return { ...link, problem: why(e) };
      }
      if (!entry) return { ...link, registered: false };
      link.registered = flag(entry.is_registered);
      link.connected = flag(entry.is_user_connected);
      link.username = text(entry.username) ? entry.username : null;
      if (!text(entry.id) && !Number.isInteger(entry.id)) return { ...link, statusProblem: "no id given" };
      try {
        const r = await call("GitHub connection status", "GET", PATHS.codeService(team, String(entry.id)), { limitMs });
        need(text(r.json?.status), r);
        const error = r.json.error;
        link.status = r.json.status + (error ? ` (${(text(error) ? error : JSON.stringify(error)).slice(0, 200)})` : "");
      } catch (e) {
        link.statusProblem = why(e);
      }
      return link;
    },

    async preflightIssues(team, cloneUrl) {
      const r = await call("repository check", "POST", PATHS.preflight(team), { body: { git_remote_url: cloneUrl } });
      return list(r, "issues");
    },

    async productRepositories(team, product) {
      const r = await call("connected repository", "GET", PATHS.productRepos(team, product));
      const repos = list(r, "primary_repos");
      need(repos.every((p) => text(p?.repo?.id)), r);
      return repos;
    },

    async defaultVersions(team) {
      const r = await call("Xcode versions", "GET", PATHS.options(team));
      const { default_xcode_version: xcode, default_macos_version: macos } = r.json ?? {};
      // The type is not certain, so any value is passed on as it came.
      need(Boolean(xcode) && Boolean(macos), r);
      return { xcodeVersion: xcode, macosVersion: macos };
    },

    async nextNumber(team, product) {
      const r = await call("next build number", "GET", PATHS.number(team, product));
      need(Number.isSafeInteger(r.json?.next_build_number), r);
      return r.json.next_build_number;
    },

    /* ---- writes ---- */

    async createProduct(team, { handle, name }) {
      const r = await call("turn on Xcode Cloud", "POST", PATHS.onboard(team), {
        body: {
          repo_handle: handle,
          project_name: name,
          target_name: name,
          target_type: "app",
          deployment_target: CONFIG.deploymentTarget,
          device_families: ["iPhone"],
          product_creation_entry_point: "report_navigator"
        }
      });
      need(text(r.json?.onboard_result?.target_id), r);
      return r.json.onboard_result.target_id;
    },

    async putWorkflow(team, product, workflow, content) {
      await call("save workflow", "PUT", PATHS.workflow(team, product, workflow), { body: content, mayBeEmpty: true });
    },

    async linkApp(team, product, app) {
      await call("connect app", "PUT", PATHS.link(team, product), {
        body: { app_name: app.name, bundle_id: app.bundleId, primary_locale: app.locale, sku: app.sku },
        mayBeEmpty: true
      });
    },

    async setNextNumber(team, product, n) {
      await call("set build number", "PUT", `${PATHS.number(team, product)}?next_build_number=${n}`, { mayBeEmpty: true });
    },

    // Nothing is known about the answer, so it is accepted when empty or JSON and not read further.
    async startBuild(team, product, build, workflow, branch) {
      await call("start build", "PUT", PATHS.build(team, product, build), {
        body: { workflowID: workflow, branchName: branch, clean: true },
        mayBeEmpty: true
      });
    }
  };
}
