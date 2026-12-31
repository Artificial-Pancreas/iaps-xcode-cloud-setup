// A stand-in for Apple and GitHub, written only from apple-calls.md, its observed answers included. It says nothing about how
// the real services behave beyond that file.

export const TEAM = "11111111-aaaa-4bbb-8ccc-000000000001";
export const APPLE_ID = "ABCDE12345";
export const BUNDLE = `ru.artpancreas.${APPLE_ID}.FreeAPS`;
export const CUSTOM = `eu.artpancreas.${APPLE_ID}.FreeAPS`;
export const OWNER = "sample-user";
export const GROUP = "group-1";
export const PRODUCT = "22222222-aaaa-4bbb-8ccc-000000000002";
const SCRIPT = "ci_scripts/ci_post_clone.sh";
export const REFUSAL = {
  message: `You must have \u201DAdmin\u201D permission to the repository \u201Dhttps://github.com/${OWNER}/iAPS.git\u201D.`,
  details: [],
  actions: [],
  recovery_actions: [{ dismiss_label: "OK" }, { feedback_label: "Provide Feedback", feedback_component: "Xcode Cloud | New Bugs" }],
  should_show_error: true
};
export const HANDLE = { provider: "github", repo_id: "555000111", host: "github.com" };

const reply = (status, body = "", extra = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  redirected: false,
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  ...extra
});
const copy = (v) => structuredClone(v);

export function uuids() {
  let n = 0;
  return () => `33333333-aaaa-4bbb-8ccc-${String(++n).padStart(12, "0")}`;
}

export function fakeWorld(options = {}) {
  const world = {
    teams: [
      { id: TEAM, name: "Sample Team", wwdr_team_id: APPLE_ID, public_provider_id: TEAM, links: { scm_setup_link: "https://example.invalid/x" } },
      { id: "no-developer-id", name: "Unusable" }
    ],
    active: TEAM,
    app: { name: "Sample iAPS", bundle_id: BUNDLE, primary_locale: "en-US", sku: "sku-1" },
    versions: ["7", "12.1", "9"],
    products: [],
    workflows: {},
    nextNumber: 1,
    connected: true,
    issues: [],
    // Apple refuses the product although it gave a handle, as seen on a real account.
    refuseProduct: false,
    services: [{ id: "service-000042", provider: "github", provider_display_name: "GitHub", is_registered: true, is_user_connected: true, username: OWNER }],
    connection: { status: "success" },
    page: { state: "needs_install", web_url: "https://github.com/apps/sample" },
    ownerType: "User",
    repoUrl: `https://github.com/${OWNER}/iAPS.git`,
    groups: [{ id: GROUP, attributes: { name: "Testers", isInternalGroup: true, hasAccessToAllBuilds: true } }],
    // Branch name -> whether it has the build script.
    fork: { main: false, dev: true },
    upstream: { main: false, dev: true, special: false },
    builds: [],
    log: [],
    override: null,
    ...options
  };

  const github = (path, query) => {
    if (path.startsWith("/users/")) return world.ownerType ? reply(200, { login: path.slice(7), type: world.ownerType }) : reply(403, "limit");
    const m = /^\/repos\/([^/]+)\/iAPS(\/.*)?$/.exec(path);
    const branches = m?.[1] === OWNER ? world.fork : m?.[1] === "Artificial-Pancreas" ? world.upstream : null;
    if (!branches) return reply(404, { message: "Not Found" });
    const rest = m[2] ?? "";
    if (!rest) return reply(200, { full_name: `${m[1]}/iAPS` });
    if (rest === "/branches") return reply(200, Object.keys(branches).slice((query.get("page") - 1) * 100, query.get("page") * 100).map((name) => ({ name })));
    if (rest.startsWith("/branches/")) {
      const name = decodeURIComponent(rest.slice(10));
      return name in branches ? reply(200, { name }) : reply(404, {});
    }
    if (rest === `/contents/${SCRIPT}`) return branches[query.get("ref")] ? reply(200, "#!/bin/sh\n") : reply(404, {});
    throw new Error(`unknown GitHub call ${path}`);
  };

  const apple = (method, path, query, body) => {
    if (path === "/ci/api/teams-v2") return reply(200, world.teams);
    if (path === "/olympus/v1/session") return reply(200, { provider: { publicProviderId: world.active }, user: { emailAddress: "someone@example.invalid" } });
    if (path === "/iris/v1/apps") return reply(200, { data: [{ id: "900", attributes: { bundleId: `${BUNDLE}.other` } }, { id: "901", attributes: { bundleId: world.app?.bundle_id } }] });
    if (path === "/iris/v1/builds") return reply(200, { data: world.versions.map((version) => ({ attributes: { version } })) });
    if (path === "/iris/v1/betaGroups" && method === "GET") return reply(200, { data: world.groups });
    const base = `/ci/api/teams/${TEAM}/`;
    if (!path.startsWith(base)) throw new Error(`unknown Apple call ${method} ${path}`);
    const rest = path.slice(base.length);
    const call = `${method} ${rest}`;
    if (call === "GET apps/find") return world.app && query.get("bundle_id") === world.app.bundle_id ? reply(200, world.app) : reply(404, "");
    if (call === "GET products-v5") return reply(200, { items: world.products });
    if (call === "POST setup-flow/scm-repositories") {
      const entry = { host_and_port: "github.com", git_clone_url: body.repositories[0].git_clone_url, desired_permissions: "admin", repo_name: "iAPS", authentication_not_required: false, owner_name: OWNER, provider: "github" };
      return reply(200, [world.connected ? { ...entry, repo_handle: HANDLE } : entry]);
    }
    if (call === "GET setup-flow/scm-providers") return reply(200, world.page);
    if (call === "POST onboarding-preflight-v2") return reply(200, { issues: world.issues });
    if (call === "GET scm-providers-v2") return reply(200, world.services);
    if (/^GET scm-providers\/[^/]+\/connection-v2$/.test(call)) return reply(200, world.connection);
    if (call === "GET configuration-options-v9") return reply(200, { default_xcode_version: { kind: "latest" }, default_macos_version: "26" });
    if (call === "POST onboard-target") {
      if (world.refuseProduct) return reply(400, REFUSAL);
      world.products.push({ id: PRODUCT, name: body.project_name });
      world.workflows[PRODUCT] = {};
      return reply(200, { onboard_result: { target_id: PRODUCT } });
    }
    let m = /^PUT targets\/([^/]+)\/distribution-setup$/.exec(call);
    if (m) {
      Object.assign(world.products.find((p) => p.id === m[1]), { bundle_id: body.bundle_id, app_id: "901" });
      return reply(200, "");
    }
    m = /^(GET|PUT) products\/([^/]+)\/(.+)$/.exec(call);
    if (!m || !world.products.some((p) => p.id === m[2])) throw new Error(`unknown Apple call ${call}`);
    const [, verb, product, tail] = m;
    const flows = world.workflows[product];
    if (tail === "repos-v2") return reply(200, { primary_repos: [{ repo: { id: "repo-1", ...(world.repoUrl ? { url: world.repoUrl } : {}) } }] });
    if (tail === "next-build-number") {
      if (verb === "GET") return reply(200, { next_build_number: world.nextNumber });
      world.nextNumber = Number(query.get("next_build_number"));
      return reply(200, "");
    }
    if (tail === "workflows-v15") return reply(200, { items: Object.entries(flows).map(([id, content]) => ({ id, content })) });
    if (tail.startsWith("workflows-v15/")) {
      const id = tail.slice(14);
      if (verb === "PUT") {
        flows[id] = copy(body);
        return reply(200, "");
      }
      return flows[id] ? reply(200, { id, content: flows[id] }) : reply(404, "");
    }
    if (verb === "PUT" && tail.startsWith("builds/")) {
      world.builds.push(body);
      return reply(200, "");
    }
    throw new Error(`unknown Apple call ${call}`);
  };

  world.fetch = async (address, init) => {
    const url = new URL(address);
    const method = init.method;
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    const entry = { host: url.host, method, path: url.pathname, query: url.searchParams, body: copy(body), init };
    world.log.push(entry);
    const forced = world.override?.(entry, reply);
    if (forced) return forced;
    if (url.host === "api.github.com") return github(url.pathname, url.searchParams);
    if (url.host === "appstoreconnect.apple.com") return apple(method, url.pathname, url.searchParams, body);
    throw new Error(`call to another host: ${url.host}`);
  };

  // Independent of the tool's own idea of a write.
  const readPosts = ["setup-flow/scm-repositories", "onboarding-preflight-v2"];
  world.writes = () => world.log.filter((e) => e.method !== "GET" && !(e.method === "POST" && readPosts.some((p) => e.path.endsWith(p))));
  world.writeNames = () => world.writes().map((e) => `${e.method} ${e.path.replace(`/ci/api/teams/${TEAM}/`, "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "*")}`);
  return world;
}

export const input = (more = {}) => ({ teamId: TEAM, owner: OWNER, branch: "main", bundleId: BUNDLE, groupId: null, manual: null, ...more });

export function finishedWorkflow(more = {}) {
  return {
    name: "iAPS TestFlight",
    description: "Made by the iAPS Xcode Cloud setup tool. Do not rename.",
    disabled: false,
    locked: false,
    clean: true,
    repo: "repo-1",
    container_file_path: "FreeAPS.xcworkspace",
    xcode_version: { kind: "latest" },
    macos_version: "26",
    start_conditions: { manual: { branch: { branch: { kind: "branch", is_all_match: true, patterns: [] } } } },
    actions: [{
      id: "action-1", action_type: "archive", default_name: "Archive - iOS", scheme: "FreeAPSWorkspace", platform: { name: "iOS" },
      is_required: true, archive_config: { distribution_type: "testFlightInternalOnly" }
    }],
    post_actions: [{
      id: "post-1", name: "TestFlight Internal Testing - iOS", type: "testFlight_internal",
      deployment_config: { archive_action_id: "action-1", testflight_deployment_ids: { beta_group_ids: [GROUP], beta_tester_ids: [] } }
    }],
    product_environment_variables: [],
    environment_variables: [],
    ...more
  };
}

export const readyWorld = (workflow = {}, more = {}) =>
  fakeWorld({
    products: [{ id: PRODUCT, name: "Sample iAPS", bundle_id: BUNDLE, app_id: "901" }],
    workflows: { [PRODUCT]: { "flow-1": finishedWorkflow(workflow), "flow-2": { name: "Someone else's", anything: true } } },
    nextNumber: 13,
    ...more
  });

/* ---- just enough of a page to run the form ---- */

class FakeElement {
  constructor(tag, document) {
    Object.assign(this, { tag, document, children: [], parent: null, handlers: {}, style: {}, disabled: false, hidden: false, value: "" });
  }
  append(...nodes) {
    for (const n of nodes) {
      const node = typeof n === "object" ? n : { text: String(n), children: [], remove() {} };
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  get firstChild() { return this.children[0] ?? null; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  focus() {}
  select() { this.selected = true; }
  addEventListener(type, f) { (this.handlers[type] ??= []).push(f); }
  fire(type) { this.handlers[type]?.forEach((f) => f({ stopPropagation() {} })); }
  click() { if (!this.disabled) this.fire("click"); }
  attachShadow() { return (this.shadow = new FakeElement("#shadow", this.document)); }
  all() { return [this, ...this.children.flatMap((c) => (c.all ? c.all() : [c]))]; }
  find(id) { return this.all().find((e) => e.id === id) ?? null; }
  get words() { return this.all().map((e) => e.text ?? "").join(" ").replace(/\s+/g, " "); }
}

export function fakePage(world) {
  const document = {
    createElement(tag) {
      const e = new FakeElement(tag, document);
      if (tag === "iframe") e.contentWindow = { fetch: world.fetch };
      return e;
    },
    getElementById: (id) => document.documentElement.find(id)
  };
  document.documentElement = new FakeElement("html", document);
  const stored = {};
  return {
    document,
    stored,
    storage: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => (stored[k] = String(v)) }
  };
}

export const settle = async (isBusy) => {
  for (let i = 0; i < 2000; i++) {
    await new Promise((r) => setImmediate(r));
    if (!isBusy()) return;
  }
  throw new Error("the form did not settle");
};
