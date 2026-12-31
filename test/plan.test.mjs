import assert from "node:assert/strict";
import { test } from "node:test";
import * as plan from "../src/plan.js";
import { finishedWorkflow, uuids } from "./fake.mjs";

const facts = (more) => ({ owner: "o", branch: "X", fork: true, forkHasBranch: true, branchHasScript: true, upstreamHasBranch: null, carrier: null, why: null, ...more });

test("branch plan: every case", () => {
  const direct = plan.planBranch(facts());
  assert.deepEqual([direct.kind, direct.startBranch, direct.codeRepo], ["direct", "X", "o/iAPS"]);
  assert.deepEqual(direct.variables, { IAPS_BRANCH: null, IAPS_REPOSITORY: null });

  const own = plan.planBranch(facts({ branchHasScript: false, carrier: "dev" }));
  assert.deepEqual([own.kind, own.startBranch, own.codeRepo], ["carrier", "dev", "o/iAPS"]);
  assert.deepEqual(own.variables, { IAPS_BRANCH: "X", IAPS_REPOSITORY: null });

  const upstream = plan.planBranch(facts({ forkHasBranch: false, branchHasScript: null, upstreamHasBranch: true, carrier: "dev" }));
  assert.equal(upstream.codeRepo, "Artificial-Pancreas/iAPS");
  assert.deepEqual(upstream.variables, { IAPS_BRANCH: "X", IAPS_REPOSITORY: "Artificial-Pancreas/iAPS" });

  const kind = (more) => plan.planBranch(facts(more)).kind;
  assert.equal(kind({ branchHasScript: false, carrier: false }), "no-script");
  assert.equal(kind({ forkHasBranch: false, upstreamHasBranch: true, carrier: false }), "no-script");
  assert.equal(kind({ forkHasBranch: false, upstreamHasBranch: false }), "no-branch");
  assert.equal(kind({ fork: false }), "no-fork");
  for (const more of [{ fork: null }, { forkHasBranch: null }, { branchHasScript: null }, { branchHasScript: false, carrier: null }, { forkHasBranch: false, upstreamHasBranch: null }]) {
    assert.equal(kind(more), "unknown", JSON.stringify(more));
  }
});

test("carrier order: dev, alpha, main, then the rest", () => {
  assert.deepEqual(plan.orderCarriers(["z", "main", "alpha", "a", "dev"]), ["dev", "alpha", "main", "z", "a"]);
  assert.deepEqual(plan.orderCarriers(["z"]), ["z"]);
});

test("manual plan", () => {
  assert.equal(plan.manualPlan({ owner: "o", branch: "X", startBranch: "X", fromUpstream: false }).kind, "direct");
  assert.deepEqual(plan.manualPlan({ owner: "o", branch: "X", startBranch: "dev", fromUpstream: true }).variables, { IAPS_BRANCH: "X", IAPS_REPOSITORY: "Artificial-Pancreas/iAPS" });
});

test("build numbers", () => {
  assert.equal(plan.highestBuild(["7", "12.1", "9"]), 12);
  assert.equal(plan.highestBuild([]), 0);
  assert.equal(plan.highestBuild(["7", "beta"]), null);
  assert.equal(plan.highestBuild([7]), null);
  assert.equal(plan.nextBuildNumber(12, 1), 13);
  assert.equal(plan.nextBuildNumber(12, 13), null);
  assert.equal(plan.nextBuildNumber(12, 40), null);
  assert.equal(plan.nextBuildNumber(0, 0), null);
});

test("variables: adding and removing keeps every other field", () => {
  const before = finishedWorkflow({
    unknown_field: { deep: [1, null] },
    environment_variables: [
      { id: "s", name: "SECRET", value: { redacted_value: "***" }, extra: 1 },
      { id: "b", name: "IAPS_BRANCH", value: { plaintext: "old" } }
    ]
  });
  const original = structuredClone(before);
  const set = plan.withVariables(before, { IAPS_BRANCH: "X", IAPS_REPOSITORY: "a/b" }, uuids());
  assert.deepEqual(before, original);
  assert.deepEqual(set.environment_variables[0], original.environment_variables[0]);
  assert.deepEqual(set.environment_variables[1], { id: "b", name: "IAPS_BRANCH", value: { plaintext: "X" } });
  assert.deepEqual(set.environment_variables[2].value, { plaintext: "a/b" });
  assert.equal(plan.variablesMatch(set, { IAPS_BRANCH: "X", IAPS_REPOSITORY: "a/b" }), true);
  assert.equal(plan.variablesMatch(set, { IAPS_BRANCH: "X", IAPS_REPOSITORY: null }), false);

  const cleared = plan.withVariables(set, { IAPS_BRANCH: null, IAPS_REPOSITORY: null }, uuids());
  assert.deepEqual(cleared, { ...original, environment_variables: [original.environment_variables[0]] });
});

test("variables: a doubled name ends up once", () => {
  const twice = finishedWorkflow({ environment_variables: ["1", "2"].map((id) => ({ id, name: "IAPS_BRANCH", value: { plaintext: id } })) });
  const once = plan.withVariables(twice, { IAPS_BRANCH: "X", IAPS_REPOSITORY: null }, uuids());
  assert.deepEqual(once.environment_variables, [{ id: "1", name: "IAPS_BRANCH", value: { plaintext: "X" } }]);
});

test("workflow recognition", () => {
  const see = (more) => plan.recogniseWorkflow(finishedWorkflow(more));
  assert.deepEqual(see(), { ours: true, differences: [], stage: "archive", audience: "internal", hasGroup: true });
  assert.equal(see({ xcode_version: "other", locked: true, start_conditions: { ...finishedWorkflow().start_conditions, branch: null } }).ours, true);
  assert.equal(see({ post_actions: [] }).hasGroup, false);
  assert.equal(see({ description: "" }).ours, false);
  assert.equal(see({ container_file_path: "Other.xcodeproj" }).ours, false);
  assert.equal(see({ actions: [] }).ours, false);
  assert.equal(see({ start_conditions: { ...finishedWorkflow().start_conditions, branch: { source: {} } } }).ours, false);
  assert.equal(see({ start_conditions: [] }).ours, false);
});

test("new workflow becomes the finished one", () => {
  const uuid = uuids();
  const first = plan.newWorkflow({ repoId: "repo-1", xcodeVersion: { kind: "latest" }, macosVersion: "26", uuid });
  assert.equal(first.actions[0].action_type, "build");
  assert.equal(plan.recogniseWorkflow(first).stage, "build");
  const last = plan.withGroups(plan.toArchive(first, "internal"), ["group-1"], uuid);
  const wanted = finishedWorkflow();
  wanted.actions[0].id = first.actions[0].id;
  wanted.post_actions[0].id = last.post_actions[0].id;
  wanted.post_actions[0].deployment_config.archive_action_id = first.actions[0].id;
  assert.deepEqual(last, wanted);
});

test("group choice", () => {
  const g = (id, allBuilds) => ({ id, name: id, allBuilds });
  assert.deepEqual(plan.chooseGroups([g("a", true), g("b", false), g("c", true)]).groups.map((x) => x.id), ["a", "c"]);
  assert.equal(plan.chooseGroups([g("a", false)]).kind, "chosen");
  assert.equal(plan.chooseGroups([g("a", false), g("b", false)]).kind, "ask");
  assert.equal(plan.chooseGroups([g("a", false), g("b", false)], "b").groups[0].id, "b");
  assert.equal(plan.chooseGroups([]).kind, "none");
});

test("finding the product", () => {
  const app = { bundleId: "a.b", name: "N" };
  const linked = { id: "1", bundle_id: "a.b", app_id: "9", name: "N" };
  const half = { id: "2", name: "N" };
  assert.deepEqual(plan.findProduct([half, linked], app), { kind: "found", id: "1", linked: true });
  assert.deepEqual(plan.findProduct([half], app), { kind: "found", id: "2", linked: false });
  assert.equal(plan.findProduct([half, { ...half, id: "3" }], app).kind, "several");
  assert.equal(plan.findProduct([{ id: "4", name: "N", app_id: "8", bundle_id: "c.d" }], app).kind, "none");
  assert.equal(plan.findProduct(Array.from({ length: 100 }, (_, i) => ({ id: `${i}`, name: "z" })), app).kind, "too-many");
});

test("repository comparison", () => {
  assert.equal(plan.repositoryMatch({ repo: { id: "1", url: "git@github.com:O/iaps.git" } }, "o"), "match");
  assert.equal(plan.repositoryMatch({ repo: { id: "1", deep: { u: "https://github.com/p/iAPS" } } }, "o"), "other");
  assert.equal(plan.repositoryMatch({ repo: { id: "1" } }, "o"), "unknown");
});

test("typed values", () => {
  for (const t of ["some-user", " @some-user ", "https://github.com/some-user/iAPS", "github.com/some-user"]) assert.equal(plan.cleanOwner(t), "some-user");
  for (const t of ["", "a b", 'a"b', "%%OWNER%%", "a@example.invalid"]) assert.equal(plan.cleanOwner(t), null, t);
  for (const t of ["main", "feature/x-1", "v1.2", "fix#3"]) assert.equal(plan.cleanBranch(t), t);
  for (const t of ["", "-x", "a b", "a..b", "a/", "a.lock", "a$(b)", "a;b", "a`b", "/a", "a//b", "é"]) assert.equal(plan.cleanBranch(t), null, t);
  assert.equal(plan.cleanBundleId("ru.artpancreas.ABCDE12345.FreeAPS"), "ru.artpancreas.ABCDE12345.FreeAPS");
  assert.equal(plan.cleanBundleId("nodots"), null);
});
