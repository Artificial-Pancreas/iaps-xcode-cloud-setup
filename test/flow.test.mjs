import assert from "node:assert/strict";
import { test } from "node:test";
import { createApple, isRightsRefusal, isWrite } from "../src/apple.js";
import { createFlow } from "../src/flow.js";
import { accountHelp, assess, stepText } from "../src/plan.js";
import { BUNDLE, CUSTOM, GROUP, HANDLE, OWNER, PRODUCT, REFUSAL, TEAM, fakeWorld, finishedWorkflow, input, readyWorld, uuids } from "./fake.mjs";

const flowOf = (world, timeoutMs = 2000) => createFlow({ fetch: world.fetch, uuid: uuids(), timeoutMs });
const checked = async (world, more) => {
  const flow = flowOf(world);
  const state = await flow.check(input(more));
  return { flow, state, view: assess(state) };
};
const flows = (world) => world.workflows[PRODUCT];
const FULL = ["create-product", "create-build-workflow", "link-app", "set-build-number", "archive-workflow", "add-group"];

/* ---- Check ---- */

test("Check: nothing set up", async () => {
  const world = fakeWorld();
  const { view, state } = await checked(world);
  assert.deepEqual(view.setup, FULL);
  assert.equal(view.start, null);
  assert.equal(view.connect, "again");
  assert.match(view.facts.join(" "), /Highest build in TestFlight: 12\./);
  assert.match(view.facts.join(" "), /not set up/);
  assert.match(view.build, /branch “main” of sample-user\/iAPS.*starts on your branch “dev”/);
  view.setup.forEach((s) => assert.ok(stepText(s, state)));
  assert.deepEqual(world.writes(), []);
});

test("Check: product but no workflow of ours", async () => {
  const world = readyWorld();
  delete flows(world)["flow-1"];
  const { view } = await checked(world);
  assert.deepEqual(view.setup, ["create-workflow"]);
  assert.match(view.notes.join(" "), /Someone else's/);
  assert.deepEqual(world.writes(), []);
});

test("Check: fully set up", async () => {
  const world = readyWorld({}, { fork: { main: true, dev: true } });
  const { view } = await checked(world);
  assert.equal(view.setup, null);
  assert.deepEqual(view.start, ["start-build"]);
  assert.deepEqual(view.blockers, []);
  assert.deepEqual(world.writes(), []);
});

test("Check: same-named workflow made by someone else", async () => {
  for (const other of [{ container_file_path: "Other.xcodeproj" }, { description: "mine" }]) {
    const world = readyWorld(other);
    const { view, flow, state } = await checked(world);
    assert.match(view.blockers.join(" "), /would not have made/);
    assert.deepEqual([view.setup, view.start, view.connect], [null, null, null]);
    await assert.rejects(flow.setUp(state, null));
    await assert.rejects(flow.startBuild(state));
    assert.deepEqual(world.writes(), []);
  }
});

test("Check: GitHub not connected, then connected", async () => {
  const world = fakeWorld({ connected: false });
  const { flow, state, view } = await checked(world);
  assert.equal(view.connect, "needed");
  assert.deepEqual([view.setup, view.start], [null, null]);
  assert.equal((await flow.connectPage(state)).address, "https://github.com/apps/sample");
  const asked = world.log.at(-1).query;
  assert.equal(asked.get("git_clone_url"), `https://github.com/${OWNER}/iAPS.git`);
  assert.equal(asked.get("desired_permissions"), "admin");
  assert.equal(asked.get("provider"), "github");
  world.connected = true;
  assert.deepEqual(assess(await flow.check(input())).setup, FULL);
  assert.deepEqual(world.writes(), []);
});

test("Check: other forms of not connected; server faults stop", async () => {
  const answer = (status, body) => (e, reply) => e.path.endsWith("scm-repositories") && reply(status, body);
  for (const [status, body] of [[200, []], [404, "no"], [422, "no"]]) {
    const { view } = await checked(fakeWorld({ override: answer(status, body) }));
    assert.equal(view.connect, "needed", `${status}`);
  }
  for (const status of [401, 403, 500]) await assert.rejects(checked(fakeWorld({ override: answer(status, "no") })), { status });
});

test("Check: Apple's preflight refuses", async () => {
  const { view } = await checked(fakeWorld({ issues: [{ odd: "thing" }] }));
  assert.match(view.blockers.join(" "), /\{"odd":"thing"\}/);
  assert.equal(view.setup, null);
});

test("Check: no such app, wrong team, other repository, switched off, no group", async () => {
  assert.match((await checked(fakeWorld(), { bundleId: "a.b" })).view.blockers.join(" "), /no app with the bundle id a\.b/);
  await assert.rejects(checked(fakeWorld({ active: "another" })), /showing another team/);
  assert.match((await checked(readyWorld({}, { repoUrl: "https://github.com/else/iAPS" }))).view.blockers.join(" "), /another repository/);
  assert.match((await checked(readyWorld({}, { repoUrl: null }))).view.notes.join(" "), /does not show which repository/);
  assert.match((await checked(readyWorld({ disabled: true }))).view.blockers.join(" "), /switched off/);
  assert.match((await checked(fakeWorld({ groups: [] }))).view.blockers.join(" "), /no internal TestFlight group/);
});

test("Check sends Apple's headers and cookies to Apple only", async () => {
  const world = fakeWorld();
  await checked(world);
  assert.deepEqual([...new Set(world.log.map((e) => e.host))].sort(), ["api.github.com", "appstoreconnect.apple.com"]);
  for (const e of world.log) {
    const isApple = e.host !== "api.github.com";
    assert.equal(e.init.credentials, isApple ? "same-origin" : "omit");
    assert.equal(e.init.headers["X-Requested-With"], isApple ? "XMLHttpRequest" : undefined);
  }
});

test("Check cannot write: the reading client refuses", async () => {
  const world = readyWorld();
  const reader = createApple({ fetch: world.fetch });
  const calls = [
    () => reader.createProduct(TEAM, {}), () => reader.putWorkflow(TEAM, PRODUCT, "w", {}), () => reader.linkApp(TEAM, PRODUCT, {}),
    () => reader.setNextNumber(TEAM, PRODUCT, 5), () => reader.startBuild(TEAM, PRODUCT, "b", "w", "dev")
  ];
  for (const c of calls) await assert.rejects(c(), /only reading/);
  assert.equal(world.log.length, 0);
  assert.equal(isWrite("DELETE", "/x"), true);
  assert.equal(isWrite("POST", "/x"), true);
});

/* ---- what Apple knows about GitHub ---- */

const service = (more) => ({ id: "service-000042", provider: "github", is_registered: true, is_user_connected: true, username: OWNER, ...more });

test("GitHub and Apple: all well", async () => {
  const { view } = await checked(readyWorld());
  assert.match(view.github.join(" "), /registered for this team.*you are connected to GitHub.*sample-user.*Connection status: success/);
  assert.equal(view.connect, null);
  assert.equal(view.github.length, 4);
});

test("GitHub and Apple: not connected keeps Connect although there is a handle", async () => {
  for (const world of [fakeWorld({ services: [service({ is_user_connected: false, username: null })] }), readyWorld({}, { services: [service({ is_user_connected: false })] })]) {
    const { view, state } = await checked(world);
    assert.equal(state.connected, true);
    assert.equal(view.connect, "needed");
    assert.match(view.github.join(" "), /not connected to GitHub.*authorize Xcode Cloud/);
    assert.deepEqual(world.writes(), []);
  }
});

const other = { services: [service({ username: "other-user" })] };
const asksOwner = (world) => world.log.filter((e) => e.path.startsWith("/users/")).length;

test("another GitHub account, personal fork: Set up is not offered and cannot run", async () => {
  const world = fakeWorld(other);
  const { flow, state, view } = await checked(world);
  assert.deepEqual([view.setup, view.start, view.connect], [null, null, "needed"]);
  assert.match(view.blockers.join(" "), /not offered while Apple knows you as other-user/);
  assert.equal(world.log.at(-1).host, "api.github.com");
  const help = accountHelp(view.account);
  assert.match(help.intro, /knows you on GitHub as other-user, but the fork belongs to sample-user.*sample-user alone/);
  assert.match(help.steps[0], /as other-user.*Authorized GitHub Apps → Xcode Cloud, and press Revoke/);
  assert.match(help.steps[1], /in this browser as sample-user\./);
  assert.equal(help.steps.length, 4);
  assert.match(help.caution, /password manager.*cancelling halfway still links.*used for Xcode Cloud by another team/);
  await assert.rejects(flow.setUp(state, null));
  assert.deepEqual(world.writes(), []);
  // Solved as on the real account.
  world.services = [service()];
  assert.deepEqual(assess(await flow.check(input())).setup, FULL);
});

test("another GitHub account, organization or unknown owner: a warning only", async () => {
  for (const [ownerType, words] of [["Organization", /is an organization\. If other-user is an admin/], [null, /If other-user is not one/], ["Bot", /If other-user is not one/]]) {
    const world = fakeWorld({ ...other, ownerType });
    const { flow, state, view } = await checked(world);
    assert.deepEqual([view.setup, view.connect, view.blockers], [FULL, "again", []]);
    assert.match(accountHelp(view.account).intro, words);
    assert.match(accountHelp(view.account).steps[1], /as an admin of sample-user\/iAPS/);
    await flow.setUp(state, null);
    assert.equal(world.writes().length, 6);
  }
});

test("another GitHub account: a finished setup can still start a build", async () => {
  const { view } = await checked(readyWorld({}, other), { branch: "dev" });
  assert.deepEqual([view.start, view.blockers], [["start-build"], []]);
  assert.equal(view.account.known, "other-user");
});

test("another GitHub account that is no longer linked: nothing to revoke", async () => {
  const { view } = await checked(fakeWorld({ services: [service({ username: "other-user", is_user_connected: false })] }));
  const help = accountHelp(view.account);
  assert.doesNotMatch(help.steps.join(" ") + help.caution, /[Rr]evok/);
  assert.equal(view.connect, "needed");
});

test("the same GitHub account in other capitals is no difference, and GitHub is not asked", async () => {
  const world = fakeWorld({ services: [service({ username: "Sample-User" })] });
  const { view } = await checked(world);
  assert.equal(view.account, null);
  assert.deepEqual(view.setup, FULL);
  assert.equal(asksOwner(world), 0);
});

test("Connect GitHub: states with and without a page", async () => {
  const of = async (page) => {
    const world = fakeWorld({ page });
    const { flow, state } = await checked(world);
    const result = await flow.connectPage(state);
    assert.deepEqual(world.writes(), []);
    return result;
  };
  assert.deepEqual(await of({ state: "setup_complete", repository: {} }), { state: "setup_complete", address: null });
  assert.deepEqual(await of({ state: "needs_install", web_url: "https://github.com/x" }), { state: "needs_install", address: "https://github.com/x" });
  assert.deepEqual(await of({ state: "needs_install", web_url: "/ci/api/x" }), { state: "needs_install", address: "https://appstoreconnect.apple.com/ci/api/x" });
  assert.deepEqual(await of({ state: "other", info_url: "https://github.com/i" }), { state: "other", address: "https://github.com/i" });
  assert.deepEqual(await of({ state: "other" }), { state: "other", address: null });
  assert.deepEqual(await of({}), { state: null, address: null });
  for (const odd of [[], { web_url: "javascript:x" }, { web_url: 5 }]) await assert.rejects(of(odd), { status: 200 });
});

test("GitHub and Apple: missing or odd answers never stop Check", async () => {
  const lines = async (more) => {
    const world = readyWorld({}, more);
    const { view } = await checked(world);
    assert.ok(view.start, "the rest of Check is unaffected");
    assert.deepEqual(world.writes(), []);
    return view.github.join(" ");
  };
  const answer = (end, status, body) => ({ override: (e, reply) => e.path.endsWith(end) && reply(status, body) });
  for (const status of [401, 403, 404, 500]) assert.match(await lines(answer("scm-providers-v2", status, "no")), new RegExp(`could not be read \\(HTTP ${status}\\)`));
  for (const body of [{}, [null], "<html>", ""]) assert.match(await lines(answer("scm-providers-v2", 200, body)), /could not be read \(HTTP 200, unexpected form\)/);
  assert.match(await lines({ override: (e) => { if (e.path.endsWith("scm-providers-v2")) throw new TypeError("lost"); } }), /could not be read \(no answer\)/);
  assert.match(await lines({ services: [] }), /does not have GitHub registered/);
  assert.match(await lines({ services: [{ provider: "github" }] }), /does not say whether you are connected.*no GitHub name.*no id given/);
  assert.match(await lines(answer("connection-v2", 404, "")), /are connected to GitHub.*status could not be read \(HTTP 404\)/);
  assert.match(await lines({ connection: { odd: 1 } }), /status could not be read \(HTTP 200, unexpected form\)/);
  assert.match(await lines({ connection: { status: "connection_issue", error: "sample trouble" } }), /connection_issue \(sample trouble\)/);
});

test("Apple refuses the product after a handle and an empty preflight", async () => {
  const world = fakeWorld({ refuseProduct: true });
  const { flow, state, view } = await checked(world);
  assert.deepEqual([state.connected, state.issues, view.setup], [true, [], FULL]);
  await assert.rejects(flow.setUp(state, null), { status: 400, maybeApplied: false, stepsDone: 0, appleMessage: REFUSAL.message });
  assert.deepEqual(world.writeNames(), ["POST onboard-target"]);
  assert.deepEqual(world.products, []);
  assert.equal(isRightsRefusal(REFUSAL.message), true);
  for (const other of [null, "The build number must be greater than 1.", "You need the Admin role"]) assert.equal(isRightsRefusal(other), false);
});

/* ---- plan from GitHub ---- */

test("branch plan from GitHub answers", async () => {
  const of = async (branch, more = {}) => (await checked(fakeWorld(more), { branch })).state.plan;
  assert.equal((await of("dev")).kind, "direct");
  assert.equal((await of("main")).startBranch, "dev");
  assert.deepEqual((await of("special")).variables, { IAPS_BRANCH: "special", IAPS_REPOSITORY: "Artificial-Pancreas/iAPS" });
  assert.equal((await of("nowhere")).kind, "no-branch");
  assert.equal((await of("main", { fork: { main: false, dev: false } })).kind, "no-script");
  assert.equal((await of("main", { fork: { main: false, zeta: true, alpha: true } })).startBranch, "alpha");
  assert.equal((await of("main", { fork: { main: false, zeta: true } })).startBranch, "zeta");
  assert.equal((await of("main", { fork: null })).kind, "no-fork");
  assert.equal((await of("a/b", { fork: { "a/b": true } })).kind, "direct");
  // A tag or commit can answer to `ref`, but only a branch can be started.
  assert.equal((await of("v1", { fork: { dev: true } })).kind, "no-branch");
  const many = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`b${i}`, false]));
  assert.equal((await of("b0", { fork: many })).kind, "unknown");
  assert.equal((await of("b0", { fork: { ...many, dev: true } })).startBranch, "dev");
});

test("GitHub unavailable: unknown, then the user's own words", async () => {
  for (const override of [
    (e, reply) => e.host === "api.github.com" && reply(403, "limit"),
    (e) => { if (e.host === "api.github.com") throw new TypeError("blocked"); }
  ]) {
    const world = readyWorld({}, { override });
    const { view, flow } = await checked(world);
    assert.equal(view.start, null);
    assert.equal(view.askManual, true);
    assert.match(view.build, /could not be asked/);
    const state = await flow.check(input({ manual: { startBranch: "dev", fromUpstream: false } }));
    assert.deepEqual(assess(state).start, ["set-variables", "start-build"]);
    assert.match(assess(state).notes.join(" "), /nothing has confirmed it/);
    await flow.startBuild(state);
    assert.equal(world.builds[0].branchName, "dev");
  }
});

/* ---- Set up ---- */

test("Set up from nothing: order and bodies", async () => {
  const world = fakeWorld();
  const { flow, state } = await checked(world);
  const done = [];
  await flow.setUp(state, null, (t) => done.push(t));
  assert.deepEqual(world.writeNames(), [
    "POST onboard-target",
    "PUT products/*/workflows-v15/*",
    "PUT targets/*/distribution-setup",
    "PUT products/*/next-build-number",
    "PUT products/*/workflows-v15/*",
    "PUT products/*/workflows-v15/*"
  ]);
  const w = world.writes();
  assert.deepEqual(w[0].body, {
    repo_handle: HANDLE, project_name: "Sample iAPS", target_name: "Sample iAPS", target_type: "app",
    deployment_target: "17.6", device_families: ["iPhone"], product_creation_entry_point: "report_navigator"
  });
  assert.equal(w[1].body.content, undefined);
  assert.equal(w[1].body.actions[0].action_type, "build");
  assert.deepEqual(w[1].body.actions[0].archive_config, { distribution_type: "none" });
  assert.deepEqual(w[1].body.xcode_version, { kind: "latest" });
  assert.deepEqual(w[2].body, { app_name: "Sample iAPS", bundle_id: BUNDLE, primary_locale: "en-US", sku: "sku-1" });
  assert.equal(w[3].query.get("next_build_number"), "13");
  assert.equal(w[3].body, undefined);
  assert.equal(w[4].body.actions[0].action_type, "archive");
  assert.equal(w[4].body.actions[0].id, w[1].body.actions[0].id);
  assert.deepEqual(w[4].body.post_actions, []);
  assert.deepEqual(w[5].body.post_actions[0].deployment_config, {
    archive_action_id: w[1].body.actions[0].id, testflight_deployment_ids: { beta_group_ids: [GROUP], beta_tester_ids: [] }
  });
  assert.equal(new Set([w[1].path, w[4].path, w[5].path]).size, 1);
  assert.equal(done.length, 6);
  const after = assess(await flow.check(input()));
  assert.equal(after.setup, null);
  assert.deepEqual(after.start, ["set-variables", "start-build"]);
});

test("Set up beside other workflows leaves them alone", async () => {
  const world = readyWorld({}, { nextNumber: 1 });
  delete flows(world)["flow-1"];
  const before = structuredClone(flows(world)["flow-2"]);
  const { flow, state, view } = await checked(world);
  assert.deepEqual(view.setup, ["set-build-number", "create-workflow"]);
  await flow.setUp(state, null);
  assert.deepEqual(world.writeNames(), ["PUT products/*/next-build-number", "PUT products/*/workflows-v15/*"]);
  assert.deepEqual(flows(world)["flow-2"], before);
  assert.equal(Object.keys(flows(world)).length, 2);
});

test("Set up continues after stopping at any write, without a second product or workflow", async () => {
  for (let stopAt = 0; stopAt < 6; stopAt++) {
    const world = fakeWorld();
    let n = 0;
    world.override = (e, reply) => (e.method === "PUT" || e.path.endsWith("onboard-target")) && n++ === stopAt && reply(500, "fault");
    const { flow, state } = await checked(world);
    await assert.rejects(flow.setUp(state, null), { status: 500, maybeApplied: true });
    assert.equal(world.writes().length, stopAt + 1, "nothing is written after the fault");
    world.override = null;
    const again = await flow.check(input());
    assert.deepEqual(assess(again).setup.filter((s) => !FULL.includes(s)), []);
    await flow.setUp(again, null);
    assert.equal(world.products.length, 1);
    assert.equal(Object.keys(flows(world)).length, 1);
    assert.equal(assess(await flow.check(input())).setup, null);
  }
});

test("Set up stops when things changed since Check", async () => {
  const world = fakeWorld();
  const { flow, state } = await checked(world);
  world.products.push({ id: PRODUCT, name: "Sample iAPS" });
  world.workflows[PRODUCT] = {};
  await assert.rejects(flow.setUp(state, null), /different from the last check/);
  assert.deepEqual(world.writes(), []);
});

test("Set up: several unmarked groups need a choice", async () => {
  const g = (id) => ({ id, attributes: { name: id, isInternalGroup: true, hasAccessToAllBuilds: false } });
  const world = fakeWorld({ groups: [g("g1"), g("g2"), { id: "ext", attributes: { name: "ext", isInternalGroup: false } }] });
  const { flow, state, view } = await checked(world);
  assert.equal(view.askGroup, true);
  assert.deepEqual(state.groupChoice.groups.map((x) => x.id), ["g1", "g2"]);
  await assert.rejects(flow.setUp(state, null), /Pick a TestFlight group/);
  assert.deepEqual(world.writes(), []);
  await flow.setUp({ ...state, groupChoice: { kind: "chosen", groups: [state.groupChoice.groups[1]] } }, "g2");
  assert.deepEqual(world.writes().at(-1).body.post_actions[0].deployment_config.testflight_deployment_ids.beta_group_ids, ["g2"]);
});

test("Build number: not written when it would be 1 or is already high enough", async () => {
  for (const more of [{ versions: [] }, { nextNumber: 50 }]) {
    const world = fakeWorld(more);
    const { flow, state } = await checked(world);
    await flow.setUp(state, null);
    assert.ok(!world.writeNames().some((w) => w.includes("next-build-number")));
  }
});

/* ---- Start ---- */

test("Start directly: old choice is removed first", async () => {
  const kept = { id: "k", name: "OTHER", value: { redacted_value: "" } };
  const world = readyWorld({ extra: 1, environment_variables: [kept, { id: "b", name: "IAPS_BRANCH", value: { plaintext: "old" } }, { id: "r", name: "IAPS_REPOSITORY", value: { plaintext: "a/b" } }] });
  const { flow, state, view } = await checked(world, { branch: "dev" });
  assert.deepEqual(view.start, ["set-variables", "start-build"]);
  await flow.startBuild(state);
  assert.deepEqual(world.writeNames(), ["PUT products/*/workflows-v15/flow-1", "PUT products/*/builds/*"]);
  assert.deepEqual(world.writes()[0].body, finishedWorkflow({ extra: 1, environment_variables: [kept] }));
  assert.deepEqual(world.builds, [{ workflowID: "flow-1", branchName: "dev", clean: true }]);
});

test("Start through another branch, with the number raised", async () => {
  const world = readyWorld({}, { nextNumber: 5 });
  const { flow, state, view } = await checked(world, { branch: "special" });
  assert.deepEqual(view.start, ["set-variables", "set-build-number", "start-build"]);
  await flow.startBuild(state);
  assert.deepEqual(world.writes()[0].body.environment_variables.map((v) => [v.name, v.value.plaintext]), [["IAPS_BRANCH", "special"], ["IAPS_REPOSITORY", "Artificial-Pancreas/iAPS"]]);
  assert.equal(world.nextNumber, 13);
  assert.equal(world.builds[0].branchName, "dev");
});

test("Start stops if the saved choice did not hold or the plan changed", async () => {
  const lost = readyWorld({}, { override: (e, reply) => e.method === "PUT" && e.path.includes("workflows-v15") && reply(200, "") });
  const a = await checked(lost);
  await assert.rejects(a.flow.startBuild(a.state), /No build was started/);
  assert.deepEqual(lost.builds, []);

  const moved = readyWorld();
  const b = await checked(moved);
  moved.fork.main = true;
  await assert.rejects(b.flow.startBuild(b.state), /different from the last check/);
  assert.deepEqual(moved.writes(), []);
});

/* ---- bundle id ---- */

const customApp = { app: { name: "Sample iAPS", bundle_id: CUSTOM, primary_locale: "en-US", sku: "sku-1" } };
const customReady = (workflow = {}) => readyWorld(workflow, { ...customApp, products: [{ id: PRODUCT, name: "Sample iAPS", bundle_id: CUSTOM, app_id: "901" }] });
const appId = (value) => ({ id: "a", name: "APP_IDENTIFIER", value: { plaintext: value } });
const mine = { bundleId: CUSTOM, branch: "dev" };
const read = (content) => content.environment_variables.map((v) => [v.name, v.value.plaintext]);

test("default bundle id: no variable", async () => {
  const world = fakeWorld();
  const { flow, state, view } = await checked(world);
  assert.match(view.build, /the default of iAPS for your team/);
  await flow.setUp(state, null);
  for (const w of world.writes().filter((e) => e.path.includes("workflows-v15"))) assert.deepEqual(read(w.body), []);
});

test("another bundle id: in the workflow from the first write", async () => {
  const world = fakeWorld(customApp);
  const { flow, state, view } = await checked(world, mine);
  assert.match(view.build, /bundle id eu\.artpancreas\.ABCDE12345\.FreeAPS.*APP_IDENTIFIER/);
  assert.match(stepText("create-build-workflow", state), new RegExp(CUSTOM));
  await flow.setUp(state, null);
  const saved = world.writes().filter((e) => e.path.includes("workflows-v15"));
  assert.equal(saved.length, 3);
  for (const w of saved) assert.deepEqual(read(w.body), [["APP_IDENTIFIER", CUSTOM]]);
  assert.deepEqual(assess(await flow.check(input(mine))).start, ["start-build"]);

  const linked = customReady();
  delete flows(linked)["flow-1"];
  const b = await checked(linked, mine);
  await b.flow.setUp(b.state, null);
  assert.deepEqual(read(linked.writes()[0].body), [["APP_IDENTIFIER", CUSTOM]]);
});

test("another bundle id: a workflow of an older version is corrected before the build", async () => {
  const world = customReady();
  const { flow, state, view } = await checked(world, mine);
  assert.deepEqual(view.start, ["set-variables", "start-build"]);
  assert.equal(stepText("set-variables", state), `Save the bundle id ${CUSTOM} in the workflow`);
  await flow.startBuild(state);
  assert.deepEqual(world.writeNames(), ["PUT products/*/workflows-v15/flow-1", "PUT products/*/builds/*"]);
  assert.deepEqual(read(world.writes()[0].body), [["APP_IDENTIFIER", CUSTOM]]);
});

test("another bundle id: an unfinished workflow is corrected when it is finished", async () => {
  const build = finishedWorkflow().actions[0];
  const world = customReady({ actions: [{ ...build, action_type: "build", archive_config: { distribution_type: "none" } }], post_actions: [] });
  const { flow, state, view } = await checked(world, mine);
  assert.deepEqual(view.setup, ["archive-workflow", "add-group"]);
  assert.match(stepText("archive-workflow", state), /and save the bundle id eu\./);
  await flow.setUp(state, null);
  assert.deepEqual(read(world.writes()[0].body), [["APP_IDENTIFIER", CUSTOM]]);
});

test("a different saved bundle id is shown before it is changed or removed", async () => {
  const old = customReady({ environment_variables: [appId("old.sample.FreeAPS")] });
  const a = await checked(old, mine);
  assert.match(a.view.facts.join(" "), /Saved bundle id: old\.sample\.FreeAPS/);
  assert.match(stepText("set-variables", a.state), new RegExp(`Save the bundle id ${CUSTOM} in the workflow instead of old.sample.FreeAPS`));

  const back = readyWorld({ environment_variables: [appId(CUSTOM)] });
  const b = await checked(back);
  assert.match(stepText("set-variables", b.state), /^Save the choice in the workflow: build “main”.*; remove the bundle id eu\./);
  await b.flow.startBuild(b.state);
  assert.deepEqual(read(back.writes()[0].body), [["IAPS_BRANCH", "main"]]);
});

test("Start refuses when the bundle id did not hold or was changed since Check", async () => {
  const lost = customReady();
  lost.override = (e, reply) => e.method === "PUT" && e.path.includes("workflows-v15") && reply(200, "");
  const a = await checked(lost, mine);
  await assert.rejects(a.flow.startBuild(a.state), /branch or bundle id you were shown\. No build was started/);
  assert.deepEqual(lost.builds, []);

  const world = customReady({ environment_variables: [appId(CUSTOM)] });
  const b = await checked(world, mine);
  flows(world)["flow-1"].environment_variables[0].value.plaintext = "old.sample.FreeAPS";
  await assert.rejects(b.flow.startBuild(b.state), /different from the last check/);
  assert.deepEqual(world.writes(), []);
});

test("bundle id not found: the one that exists is named", async () => {
  const typo = await checked(fakeWorld(), mine);
  assert.match(typo.view.blockers.join(" "), new RegExp(`no app with the bundle id ${CUSTOM}\\. It does have ${BUNDLE}`));
  const byDefault = await checked(fakeWorld(customApp), { savedBundleId: CUSTOM });
  assert.match(byDefault.view.blockers.join(" "), new RegExp(`no app with the bundle id ${BUNDLE}\\. It does have ${CUSTOM}`));
  assert.match((await checked(fakeWorld(customApp))).view.blockers.join(" "), /may start with something other than/);
});

/* ---- internal and external testers ---- */

const EXTERNAL = "testFlightExternalAndAppStore";
const INTERNAL = "testFlightInternalOnly";
const kindOf = (content) => content.actions[0].archive_config.distribution_type;
const externalFlow = (more = {}) => {
  const w = finishedWorkflow({ locked: true, ...more });
  w.actions[0].archive_config.distribution_type = EXTERNAL;
  return w;
};
const saved = (world) => world.writes().filter((e) => e.path.includes("workflows-v15")).map((e) => e.body);

test("testers: the default is internal only and does not lock", async () => {
  const world = fakeWorld();
  const { flow, state, view } = await checked(world);
  assert.match(view.build, /internal testers only/);
  await flow.setUp(state, null);
  assert.deepEqual([kindOf(saved(world).at(-1)), saved(world).at(-1).locked], [INTERNAL, false]);
});

test("testers: external from the start, delivery stays internal", async () => {
  const linked = readyWorld();
  delete flows(linked)["flow-1"];
  for (const world of [fakeWorld(), linked]) {
    const { flow, state, view } = await checked(world, { audience: "external" });
    assert.match(view.build, /by hand in App Store Connect/);
    assert.match(view.setup.map((s) => stepText(s, state)).join(" "), /internal and external testers.*lock it/);
    await flow.setUp(state, null);
    const last = saved(world).at(-1);
    assert.deepEqual([kindOf(last), last.locked], [EXTERNAL, true]);
    assert.deepEqual(last.post_actions.map((p) => p.type), ["testFlight_internal"]);
    assert.equal(world.log.some((e) => e.path.startsWith("/iris/") && e.method !== "GET"), false);
    const next = assess(await flow.check(input()));
    assert.equal(next.start.includes("set-audience"), false, "without a new choice the workflow is kept");
  }
});

test("testers: an existing workflow keeps its kind over the remembered one until the user chooses", async () => {
  const world = readyWorld(externalFlow());
  const kept = await checked(world, { branch: "dev", savedAudience: "internal" });
  assert.equal(kept.state.audience, "external");
  assert.deepEqual(kept.view.start, ["start-build"]);
  assert.deepEqual((await checked(fakeWorld(), { savedAudience: "external" })).state.audience, "external");
});

test("testers: Start changes the kind both ways and nothing else", async () => {
  for (const [from, audience, words, want] of [
    [finishedWorkflow({ extra: 1 }), "external", /can be given to external testers, and lock it/, externalFlow({ extra: 1 })],
    [externalFlow({ extra: 1 }), "internal", /are for internal testers only$/, finishedWorkflow({ extra: 1, locked: true })]
  ]) {
    const world = readyWorld(from);
    const { flow, state, view } = await checked(world, { branch: "dev", audience });
    assert.deepEqual(view.start, ["set-audience", "start-build"]);
    assert.match(stepText("set-audience", state), words);
    await flow.startBuild(state);
    assert.deepEqual(saved(world), [want]);
    assert.equal(world.builds.length, 1);
  }
});

test("testers: Set up changes the kind of an archive workflow without a group", async () => {
  const world = readyWorld({ post_actions: [] });
  const { flow, state, view } = await checked(world, { audience: "external" });
  assert.deepEqual(view.setup, ["set-audience", "add-group"]);
  await flow.setUp(state, null);
  assert.equal(kindOf(flows(world)["flow-1"]), EXTERNAL);
});

test("testers: Start refuses if the kind did not hold or changed", async () => {
  const lost = readyWorld({}, { override: (e, reply) => e.method === "PUT" && e.path.includes("workflows-v15") && reply(200, "") });
  const a = await checked(lost, { branch: "dev", audience: "external" });
  await assert.rejects(a.flow.startBuild(a.state), /did not keep the choice of testers/);

  const moved = readyWorld();
  const b = await checked(moved, { branch: "dev" });
  flows(moved)["flow-1"] = externalFlow();
  await assert.rejects(b.flow.startBuild(b.state), /different from the last check/);

  // Changed by someone else between the last look and the start.
  const late = readyWorld({}, { nextNumber: 5 });
  const c = await checked(late, { branch: "dev", audience: "internal" });
  late.override = (e) => { if (e.method === "PUT" && e.path.endsWith("next-build-number")) flows(late)["flow-1"] = externalFlow(); };
  await assert.rejects(c.flow.startBuild(c.state), /not set for the testers you were shown\. No build was started/);
  for (const world of [lost, moved, late]) assert.deepEqual(world.builds, []);
});

test("testers: an unknown kind is not ours", async () => {
  const w = finishedWorkflow();
  w.actions[0].archive_config.distribution_type = "somethingElse";
  assert.match((await checked(readyWorld(w))).view.blockers.join(" "), /how the app is distributed/);
});

/* ---- unexpected answers ---- */

test("Check stops at any unexpected answer from Apple", async () => {
  const bad = {
    "/ci/api/teams-v2": { items: [] },
    "/olympus/v1/session": {},
    "/apps/find": { name: "x" },
    "/iris/v1/apps": {},
    "/iris/v1/builds": { data: [{ attributes: { version: "abc" } }] },
    "/iris/v1/betaGroups": { data: [{}] },
    "/products-v5": [],
    "/workflows-v15": { items: [{ id: "x" }] },
    "/workflows-v15/flow-1": { id: "flow-1", name: "not wrapped" },
    "/next-build-number": { next_build_number: "13" },
    "/repos-v2": {},
    "/scm-repositories": {}
  };
  for (const [end, body] of Object.entries(bad)) {
    for (const answer of [body, "<html>sign in</html>", ""]) {
      const world = readyWorld({}, { override: (e, reply) => e.path.endsWith(end) && reply(200, answer) });
      await assert.rejects(checked(world), { name: "StopError", status: 200 }, `${end} ${JSON.stringify(answer)}`);
      assert.deepEqual(world.writes(), []);
    }
  }
  const world = fakeWorld({ override: (e, reply) => e.path.endsWith("onboarding-preflight-v2") && reply(200, {}) });
  await assert.rejects(checked(world), { status: 200 });
});

test("Set up stops at any unexpected answer and writes nothing more", async () => {
  const cases = [
    [(e) => e.path.endsWith("onboard-target"), 200, {}, 1],
    [(e) => e.path.endsWith("onboard-target"), 200, "", 1],
    [(e) => e.path.endsWith("onboard-target"), 403, "no", 1],
    [(e) => e.path.endsWith("repos-v2"), 200, { primary_repos: [] }, 1],
    [(e) => e.path.endsWith("configuration-options-v9"), 200, {}, 1],
    [(e) => e.method === "PUT" && e.path.includes("workflows-v15"), 200, "<html>", 2],
    [(e) => e.path.endsWith("distribution-setup"), 409, "no", 3],
    [(e) => e.path.endsWith("distribution-setup"), 200, "", 3]
  ];
  for (const [hits, status, body, writes] of cases) {
    const world = fakeWorld();
    const { flow, state } = await checked(world);
    world.override = (e, reply) => hits(e) && reply(status, body);
    await assert.rejects(flow.setUp(state, null), { name: "StopError" });
    assert.equal(world.writes().length, writes);
  }
});

test("errors carry status, a short excerpt and whether a write may have happened", async () => {
  const of = async (override, call) => {
    const world = readyWorld({}, { override });
    const api = createApple({ fetch: world.fetch, allowWrites: true, timeoutMs: 30 });
    return call(api).then(() => null, (e) => e);
  };
  const put = (api) => api.setNextNumber(TEAM, PRODUCT, 5);
  const long = await of((e, reply) => reply(500, "x".repeat(5000)), put);
  assert.deepEqual([long.status, long.excerpt.length, long.maybeApplied], [500, 400, true]);
  assert.equal((await of((e, reply) => reply(400, "no"), put)).maybeApplied, false);
  assert.match((await of((e, reply) => reply(404, ""), (a) => a.products(TEAM))).message, /may have changed/);
  assert.match((await of((e, reply) => reply(401, ""), (a) => a.products(TEAM))).message, /signed out/);
  assert.match((await of((e, reply) => reply(200, "{}", { redirected: true }), put)).message, /another page/);
  const hung = await of(() => new Promise(() => {}), put);
  assert.match(hung.message, /no answer within/);
  assert.equal(hung.maybeApplied, true);
});
