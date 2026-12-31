// Runs the finished scripts, as built for the bookmark and the shortcut, on a stand-in page.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { SHORTCUT_FILE, bookmarkAddress, bookmarkScript, guide, plainBookmarkScript, plist, shortcut, shortcutHash, shortcutScript } from "../build.mjs";
import { APPLE_ID, BUNDLE, CUSTOM, OWNER, PRODUCT, REFUSAL, TEAM, fakePage, fakeWorld, readyWorld, settle, uuids } from "./fake.mjs";

const HOST = "iaps-xcode-cloud-form";

async function open(world, script = bookmarkScript(), hostname = "appstoreconnect.apple.com", clipboard = null) {
  const page = fakePage(world);
  const alerts = [];
  const context = vm.createContext({
    document: page.document, localStorage: page.storage, location: { hostname }, alert: (t) => alerts.push(t),
    crypto: { randomUUID: uuids() }, navigator: { userAgent: "Sample Browser 1.0", clipboard: { writeText: async (t) => { if (!clipboard) throw new Error("refused"); clipboard.push(t); } } },
    URLSearchParams, AbortController, setTimeout, clearTimeout
  });
  let completed = 0;
  context.completion = () => completed++;
  const run = () => vm.runInContext(script, context);
  const value = run();
  const root = () => page.document.getElementById(HOST)?.shadow;
  const find = (id) => root().find(id);
  const idle = () => settle(() => root() && find("check").disabled);
  const click = async (id) => {
    find(id).click();
    await idle();
  };
  if (root()) await idle();
  return { page, alerts, run, value, root, find, click, idle, completed: () => completed };
}

test("the form: check, set up, start", async () => {
  const world = fakeWorld();
  const p = await open(world);
  assert.equal(p.value, undefined);
  assert.equal(p.find("bundle").value, BUNDLE);
  assert.equal(p.find("branch").value, "main");
  assert.equal(p.find("setup"), null);

  await p.click("check");
  assert.match(p.root().words, /Enter your GitHub user name/);
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.equal(p.find("start"), null);
  assert.match(p.root().words, /If Apple refuses your fork: connect GitHub again/);
  assert.deepEqual(world.writes(), []);
  assert.deepEqual(p.page.stored, { "iaps-xcode-cloud.owner": OWNER, "iaps-xcode-cloud.branch": "main", [`iaps-xcode-cloud.bundle.${APPLE_ID}`]: BUNDLE, [`iaps-xcode-cloud.testers.${APPLE_ID}`]: "internal" });

  await p.click("setup");
  assert.equal(world.writes().length, 6);
  assert.match(p.find("log").words, /Done: Turn on Xcode Cloud/);
  assert.equal(p.find("setup"), null);
  assert.match(p.find("start").words, /Save these settings and start a build of “main”/);
  await p.click("start");
  assert.deepEqual(world.builds.map((b) => b.branchName), ["dev"]);
  assert.match(p.root().words, /Apple accepted the build request/);
  assert.equal(p.find("start"), null);
});

test("the form: another bundle id is shown, carried to the build, and remembered", async () => {
  const world = fakeWorld({ app: { name: "Sample iAPS", bundle_id: CUSTOM, primary_locale: "en-US", sku: "sku-1" } });
  const p = await open(world);
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.match(p.root().words, /no app with the bundle id ru\.artpancreas/);
  const key = `iaps-xcode-cloud.bundle.${APPLE_ID}`;
  assert.equal(p.page.stored[key], undefined);
  p.find("bundle").value = CUSTOM;
  p.find("bundle").fire("input");
  await p.click("check");
  assert.equal(p.page.stored[key], CUSTOM);
  assert.match(p.find("plan").words, new RegExp(`bundle id ${CUSTOM}.*APP_IDENTIFIER`));
  await p.click("setup");
  await p.click("start");
  assert.equal(world.builds.length, 1);
  assert.equal(p.find("report").value.includes(APPLE_ID), false);

  p.find("close").click();
  p.run();
  await p.idle();
  assert.equal(p.find("bundle").value, CUSTOM);
  // The default typed by mistake: the remembered one is named.
  p.find("bundle").value = BUNDLE;
  p.find("bundle").fire("input");
  await p.click("check");
  assert.match(p.root().words, new RegExp(`It does have ${CUSTOM}`));
  assert.equal(p.page.stored[key], CUSTOM);
});

test("the form: choice of testers follows the workflow, can be changed, and is remembered", async () => {
  const world = readyWorld();
  const kind = () => world.workflows[PRODUCT]["flow-1"].actions[0].archive_config.distribution_type;
  world.workflows[PRODUCT]["flow-1"].actions[0].archive_config.distribution_type = "testFlightExternalAndAppStore";
  const p = await open(world);
  p.find("owner").value = OWNER;
  assert.equal(p.find("audience").value, "internal");
  await p.click("check");
  assert.equal(p.find("audience").value, "external");
  p.find("audience").value = "internal";
  p.find("audience").fire("change");
  assert.equal(p.find("start"), null);
  await p.click("check");
  assert.match(p.root().words, /Change the workflow so that builds are for internal testers only/);
  await p.click("start");
  assert.equal(kind(), "testFlightInternalOnly");
  assert.equal(world.builds.length, 1);

  p.page.stored[`iaps-xcode-cloud.testers.${APPLE_ID}`] = "external";
  p.find("close").click();
  p.run();
  await p.idle();
  assert.equal(p.find("audience").value, "external");
});

test("the form: editing a field withdraws the buttons", async () => {
  const p = await open(readyWorld());
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.ok(p.find("start"));
  p.find("branch").value = "dev";
  p.find("branch").fire("input");
  assert.equal(p.find("start"), null);
});

test("the form: connecting shows a link", async () => {
  const world = fakeWorld({ connected: false });
  const p = await open(world);
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.equal(p.find("setup"), null);
  await p.click("connect");
  assert.equal(p.find("connect-link").href, "https://github.com/apps/sample");
  assert.equal(p.find("connect-link").target, "_blank");
  assert.deepEqual(world.writes(), []);
});

test("the form: group picker holds back the button", async () => {
  const g = (id) => ({ id, attributes: { name: id, isInternalGroup: true, hasAccessToAllBuilds: false } });
  const world = fakeWorld({ groups: [g("g1"), g("g2")] });
  const p = await open(world);
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.equal(p.find("setup").disabled, true);
  p.find("group").value = "g2";
  p.find("group").fire("change");
  assert.equal(p.find("setup").disabled, false);
  await p.click("setup");
  assert.deepEqual(world.writes().at(-1).body.post_actions[0].deployment_config.testflight_deployment_ids.beta_group_ids, ["g2"]);
});

test("the form: entry by hand when GitHub cannot be asked", async () => {
  const world = readyWorld({}, { override: (e, reply) => e.host === "api.github.com" && reply(403, "") });
  const p = await open(world);
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.equal(p.find("start"), null);
  assert.equal(p.find("manual-branch").value, "dev");
  await p.click("manual");
  await p.click("start");
  assert.equal(world.workflows[PRODUCT]["flow-1"].environment_variables[0].value.plaintext, "main");
  assert.equal(world.builds[0].branchName, "dev");
});

test("the form: a refusal shows status and excerpt, and only Check remains", async () => {
  const world = fakeWorld();
  const p = await open(world);
  p.find("owner").value = OWNER;
  await p.click("check");
  world.override = (e, reply) => e.path.endsWith("onboard-target") && reply(503, "some trouble");
  await p.click("setup");
  assert.match(p.find("log").all().map((e) => e.text ?? "").join(" "), /may or may not have been made.*HTTP 503\nsome trouble/s);
  assert.equal(p.find("setup"), null);
  assert.equal(world.writes().length, 1);
});

test("the form: Apple refuses the GitHub rights", async () => {
  const world = fakeWorld({ refuseProduct: true });
  const copied = [];
  const p = await open(world, undefined, undefined, copied);
  assert.equal(p.find("details").hidden, true);
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.equal(p.find("details").hidden, false);
  assert.match(p.find("github").words, /Connection status: success/);
  await p.click("setup");
  const words = p.find("log").words;
  assert.match(words, /does not accept the GitHub rights.*Nothing was created\..*Installed GitHub Apps → Xcode Cloud → Configure.*must be the owner.*Connect GitHub again.*Wait a minute.*Apple says: You must have .Admin. permission.*HTTP 400/);
  assert.ok(words.indexOf(REFUSAL.message) < words.indexOf("HTTP 400"));

  p.find("copy").click();
  await new Promise((r) => setImmediate(r));
  assert.equal(copied[0], p.find("report").value);
  assert.equal(p.find("copy").textContent, "Copied");
  const text = copied[0];
  assert.match(text, /^iAPS Xcode Cloud setup tool \d+\.\d+\.\d+ \([0-9a-f]{7}\)\nDate: 20.*\nBrowser: Sample Browser 1\.0\n/);
  assert.match(text, /\* Set up Xcode Cloud\n/);
  assert.match(text, /POST \/ci\/api\/teams\/…0001\/onboard-target -> HTTP 400\n    \{"message":"You must have .Admin. permission to the repository .https:\/\/github\.com\/sample-user\/iAPS\.git/);
  assert.match(text, /"repo_handle":"<object with provider, repo_id, host>"/);
  assert.match(text, /scm-providers\/…0042\/connection-v2 -> HTTP 200\n    \{"status":"success"\}/);
  for (const secret of [TEAM, APPLE_ID, BUNDLE, "Sample Team", "example.invalid", "X-Requested-With"]) assert.equal(text.includes(secret), false, secret);
});

test("the form: a refusal while another account is linked shows that cause", async () => {
  const services = [{ id: "service-000042", provider: "github", is_registered: true, is_user_connected: true, username: "other-user" }];
  const p = await open(fakeWorld({ refuseProduct: true, services, ownerType: "Organization" }));
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.match(p.find("account").words, /knows you on GitHub as other-user/);
  await p.click("setup");
  const words = p.find("log").words;
  assert.match(words, /Nothing was created\. Apple knows you on GitHub as other-user.*press Revoke.*password manager.*Apple says/);
  assert.doesNotMatch(words, /Installed GitHub Apps/);
});

test("the form: another account on a personal fork; Connect finds nothing to open", async () => {
  const services = [{ id: "service-000042", provider: "github", is_registered: true, is_user_connected: true, username: "other-user" }];
  const p = await open(fakeWorld({ services, page: { state: "setup_complete" } }));
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.equal(p.find("setup"), null);
  await p.click("connect");
  assert.equal(p.find("connect-link"), null);
  assert.match(p.root().words, /Apple considers sample-user\/iAPS connected, so there is no page to open\. Apple knows you on GitHub as other-user/);
  assert.match(p.find("report").value, /Connect GitHub: state setup_complete, without a page/);
});

test("the form: Connect without a page and without another account", async () => {
  for (const [page, words] of [[{ state: "setup_complete" }, /no page to open\. Press Check/], [{ state: "odd_state" }, /“odd_state”.*Installed GitHub Apps/], [{}, /“not given”/]]) {
    const p = await open(fakeWorld({ page }));
    p.find("owner").value = OWNER;
    await p.click("check");
    await p.click("connect");
    assert.match(p.root().words, words);
    assert.doesNotMatch(p.root().words, /user name\. /);
  }
});

test("the form: a later refusal does not claim that nothing was created", async () => {
  const world = fakeWorld();
  const p = await open(world);
  p.find("owner").value = OWNER;
  await p.click("check");
  world.override = (e, reply) => e.path.endsWith("distribution-setup") && reply(400, REFUSAL);
  await p.click("setup");
  assert.match(p.find("log").words, /marked as done stay/);
  assert.doesNotMatch(p.find("log").words, /Nothing was created/);
});

test("the form: refused clipboard selects the text; a failed start also has details", async () => {
  const p = await open(fakeWorld({ override: (e, reply) => reply(401, "") }));
  assert.equal(p.find("details").hidden, false);
  p.find("copy").click();
  await new Promise((r) => setImmediate(r));
  assert.match(p.find("copy").textContent, /by hand/);
  assert.equal(p.find("report").selected, true);
  assert.match(p.find("report").value, /teams-v2 -> HTTP 401\n\* Stopped: You are signed out/);
});

test("running twice shows one form, Close removes it, and it can be opened again", async () => {
  const p = await open(fakeWorld());
  p.run();
  const count = () => p.page.document.documentElement.children.length;
  assert.equal(count(), 2);
  p.find("close").click();
  assert.equal(count(), 0);
  p.run();
  assert.equal(count(), 2);
  await p.idle();
});

test("signed out, then signed in", async () => {
  const world = fakeWorld({ override: (e, reply) => reply(401, "") });
  const p = await open(world);
  assert.match(p.root().words, /signed out/);
  world.override = null;
  p.find("owner").value = OWNER;
  await p.click("check");
  assert.equal(p.find("bundle").value, BUNDLE);
  assert.ok(p.find("setup"));
});

test("on another website nothing is opened or sent", async () => {
  const world = fakeWorld();
  const p = await open(world, bookmarkScript(), "example.invalid");
  assert.equal(p.root(), undefined);
  assert.equal(p.alerts.length, 1);
  assert.equal(world.log.length, 0);
});

test("the shortcut script takes the name and always completes", async () => {
  const p = await open(fakeWorld(), shortcutScript().replace("\uFFFC", OWNER));
  assert.equal(p.find("owner").value, OWNER);
  assert.equal(p.completed(), 1);
  const empty = await open(fakeWorld(), shortcutScript().replace("\uFFFC", ""));
  assert.equal(empty.find("owner").value, "");
  const elsewhere = await open(fakeWorld(), shortcutScript(), "example.invalid");
  assert.equal(elsewhere.completed(), 1);
});

test("the shortcut file", () => {
  const s = shortcut();
  const [ask, clean, run] = s.WFWorkflowActions.map((a) => a.WFWorkflowActionParameters);
  assert.equal(s.WFWorkflowImportQuestions[0].ParameterKey in ask, true);
  assert.equal(clean.WFInput.Value.attachmentsByRange["{0, 1}"].OutputUUID, ask.UUID);
  const { string, attachmentsByRange } = run.WFJavaScript.Value;
  const [[range, reference]] = Object.entries(attachmentsByRange);
  assert.equal(string.split("\uFFFC").length, 2);
  assert.equal(string[Number(/\d+/.exec(range)[0])], "\uFFFC");
  assert.equal(reference.OutputUUID, clean.UUID);
  assert.match(plist(s), /&amp;&amp;/);
});

test("the bookmark address decodes to the script", () => {
  const address = bookmarkAddress();
  assert.ok(address.startsWith("javascript:"));
  assert.match(address, /^[ -~]*$/);
  assert.equal(decodeURIComponent(address.slice(11)), bookmarkScript());
  // Below the 65,536 characters Firefox is believed to allow, with some room.
  assert.ok(address.length < 64000);
});

// Guards the published files, so it needs a build after every change in src/. No other test reads docs/.
test("docs/ is up to date (run node build.mjs first)", () => {
  const signed = existsSync(new URL(`../docs/${SHORTCUT_FILE}`, import.meta.url));
  const read = (f) => readFileSync(new URL(`../docs/${f}`, import.meta.url), "utf8");
  const stale = "docs/ is older than src/. Run node build.mjs, then the tests again.";
  assert.ok(read("index.html") === guide(signed), stale);
  if (signed) assert.ok(read("shortcut.sha256").trim() === shortcutHash(), stale);
});

test("no test data or address of ours in the scripts", () => {
  const script = bookmarkScript();
  for (const t of [APPLE_ID, OWNER]) assert.equal(script.includes(t), false);
  const hosts = [...script.matchAll(/https:\/\/([\w.-]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(hosts)].sort(), ["api.github.com", "github.com"]);
});

test("the unshortened bookmark script behaves the same", async () => {
  const run = async (script) => {
    const world = fakeWorld();
    const p = await open(world, script);
    p.find("owner").value = OWNER;
    for (const id of ["check", "setup", "start"]) await p.click(id);
    return [world.log.map(({ host, method, path, body }) => [host, method, path, body]), p.root().words, p.find("report").value.replace(/Date:.*/, "")];
  };
  assert.deepEqual(await run(bookmarkScript()), await run(plainBookmarkScript()));
});
