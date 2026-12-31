import { CONFIG } from "./config.js";
import { PATH_WORDS, StopError, createApple } from "./apple.js";
import { createGitHub } from "./github.js";
import { createJournal } from "./report.js";
import {
  accountMismatch, assess, chooseGroups, currentVariables, defaultBundleId, findProduct, highestBuild, isBuildable, manualPlan, newWorkflow, nextBuildNumber,
  identifierVariable, planBranch, recogniseWorkflow, repositoryMatch, stepText, toArchive, variablesMatch, wantedVariables, withAudience, withGroups, withVariables
} from "./plan.js";

const cloneUrl = (owner) => `https://github.com/${owner}/${CONFIG.repo}.git`;
const changed = (what) => new StopError(`${what} Nothing more was changed. Press Check to see the current state.`);

// `audience` is what the user chose in the form, or null; `savedAudience` is the choice of last time.
// input: { teamId, owner, branch, bundleId, savedBundleId, audience, savedAudience, groupId, manual: { startBranch, fromUpstream } | null }
export function createFlow({ fetch, uuid, timeoutMs }) {
  // Check and every lookup use a client that refuses to write.
  const journal = createJournal(PATH_WORDS);
  const reader = createApple({ fetch, timeoutMs, record: journal.call });
  const writer = createApple({ fetch, timeoutMs, allowWrites: true, record: journal.call });
  const github = createGitHub({ fetch, timeoutMs });

  async function loadTeams() {
    const teams = await reader.teams();
    journal.know({ ids: teams.flatMap((t) => [t.id, t.appleId, t.providerId]).filter(Boolean), names: teams.map((t) => t.name) });
    if (!teams.length) throw new StopError("This account belongs to no team of the Apple Developer Program.");
    const active = await reader.activeProvider();
    const isActive = (t) => (t.providerId ?? t.id) === active;
    return { teams, activeId: teams.find(isActive)?.id ?? null };
  }

  const highestOf = async (appId) =>
    highestBuild(await reader.buildVersions(appId, (versions) => highestBuild(versions) !== null));

  // The workflow with our name: null, { foreign } or { id, content, stage, audience, hasGroup }.
  async function findWorkflow(team, product) {
    const all = await reader.workflows(team, product);
    const named = all.filter((w) => w.name === CONFIG.workflowName);
    const others = all.filter((w) => w.name !== CONFIG.workflowName).map((w) => w.name);
    if (!named.length) return { others, workflow: null, foreign: null };
    if (named.length > 1) return { others, workflow: null, foreign: ["there are several with this name"] };
    const content = await reader.workflow(team, product, named[0].id);
    const seen = recogniseWorkflow(content);
    if (!seen.ours) return { others, workflow: null, foreign: seen.differences };
    return { others, foreign: null, workflow: { id: named[0].id, content, stage: seen.stage, audience: seen.audience, hasGroup: seen.hasGroup } };
  }

  async function ownWorkflow(team, product, workflowId) {
    const content = await reader.workflow(team, product, workflowId);
    const seen = recogniseWorkflow(content);
    if (!seen.ours) throw changed(`The workflow looks different from what this tool makes: ${seen.differences.join(", ")}.`);
    return { content, ...seen };
  }

  async function check(input) {
    journal.know({ keep: [input.owner, input.branch] });
    journal.note(`Check: fork ${input.owner}/${CONFIG.repo}, branch ${input.branch}`);
    const state = await readState(input);
    const a = assess(state);
    journal.note(`Result: plan ${state.plan.kind}, testers ${state.audience}, set up [${a.setup ?? ""}], start [${a.start ?? ""}], connect ${a.connect ?? "no"}, blockers ${a.blockers.length}`);
    return state;
  }

  // `plan` skips the GitHub lookups when the caller already has a plan and does not act on it.
  async function readState(input, plan = null) {
    const { owner, bundleId, branch } = input;
    const state = {
      input, bundleId, identifier: null, audience: "internal", existingId: null, branch, fork: `${owner}/${CONFIG.repo}`,
      app: null, appId: null, highest: 0, connected: false, connectDetail: null, handle: null, provider: null, link: null, ownerKind: null, issues: [],
      product: null, productProblem: null, workflow: null, foreign: null, otherWorkflows: [], nextNumber: null,
      repository: null, groupChoice: { kind: "none", groups: [] }, plan: { kind: "unknown", why: "not asked" }
    };

    const { teams, activeId } = await loadTeams();
    const team = teams.find((t) => t.id === input.teamId);
    if (!team) throw new StopError("The chosen team is no longer in Apple's list. Close this form and start again.");
    // TestFlight data is answered for the team the website shows, not for the one in this form.
    if (activeId !== team.id) {
      throw new StopError(`App Store Connect is showing another team. Switch to “${team.name}” in the menu at the top right of the website, then check again.`);
    }

    state.audience = input.audience ?? input.savedAudience ?? "internal";
    state.identifier = identifierVariable(bundleId, team.appleId);
    state.app = await reader.findApp(team.id, bundleId);
    if (!state.app) {
      // The app the user means is probably the default one or the one used last time.
      for (const other of new Set([defaultBundleId(team.appleId), input.savedBundleId])) {
        if (other && other !== bundleId && !state.existingId && (await reader.findApp(team.id, other))) state.existingId = other;
      }
    }
    if (state.app) {
      state.appId = await reader.appStoreId(bundleId);
      if (!state.appId) throw new StopError("Xcode Cloud knows this app, but the app list of App Store Connect does not show it. Make sure the website shows the right team.");
      state.highest = await highestOf(state.appId);

      const found = findProduct(await reader.products(team.id), state.app);
      if (found.kind === "found") {
        state.product = { id: found.id, linked: found.linked };
        const w = await findWorkflow(team.id, found.id);
        state.workflow = w.workflow;
        // Without a choice by the user the workflow stays as it is.
        state.audience = input.audience ?? w.workflow?.audience ?? state.audience;
        state.foreign = w.foreign;
        state.otherWorkflows = w.others;
        // Whether an unlinked product answers this is not known, and nothing needs it yet.
        if (found.linked) state.nextNumber = await reader.nextNumber(team.id, found.id);
        const repos = await reader.productRepositories(team.id, found.id);
        const matches = repos.map((r) => repositoryMatch(r, owner));
        state.repository = matches.includes("match") ? "match" : matches.includes("other") ? "other" : "unknown";
      } else if (found.kind !== "none") {
        state.productProblem = found.kind;
      }

      const repo = await reader.repository(team.id, cloneUrl(owner));
      state.handle = repo.handle;
      state.connected = repo.handle !== null;
      state.connectDetail = repo.detail;
      state.provider = repo.provider;
      state.link = await reader.gitHubLink(team.id);
      if (state.link.username) journal.know({ keep: [state.link.username] });
      if (accountMismatch(state)) state.ownerKind = await github.ownerKind(owner);
      if (state.connected && !state.product && !state.productProblem) state.issues = await reader.preflightIssues(team.id, cloneUrl(owner));
      state.groupChoice = chooseGroups(await reader.internalGroups(state.appId), input.groupId);
    }

    if (plan) state.plan = plan;
    else state.plan = input.manual ? manualPlan({ owner, branch, ...input.manual }) : planBranch(await github.branchFacts(owner, branch));
    return state;
  }

  async function connectPage(state) {
    const page = await reader.connectPage(state.input.teamId, cloneUrl(state.input.owner), state.provider);
    journal.note(`Connect GitHub: state ${page.state ?? "not given"}, ${page.address ? "with" : "without"} a page`);
    return page;
  }

  // Reads everything again and goes on only if the button would still do what the user was shown.
  async function confirmUnchanged(shown, input, action) {
    const fresh = await readState(input, action === "setup" ? shown.plan : null);
    const view = (s) => JSON.stringify([assess(s)[action], s.plan, s.app, s.product, s.workflow?.id, s.workflow && currentVariables(s.workflow.content), s.identifier, s.workflow?.audience, s.audience, s.groupChoice]);
    if (!assess(fresh)[action] || view(fresh) !== view(shown)) throw changed("Something is different from the last check.");
    return fresh;
  }

  async function runSteps(steps, run, state, progress) {
    let done = 0;
    for (const step of steps) {
      try {
        await run[step]();
      } catch (e) {
        if (e instanceof StopError) e.stepsDone = done;
        throw e;
      }
      done++;
      journal.note(`Done: ${step}`);
      progress(stepText(step, state));
    }
  }

  async function raiseNumber(team, product, appId) {
    const wanted = nextBuildNumber(await highestOf(appId), await reader.nextNumber(team, product));
    if (wanted === null) return;
    await writer.setNextNumber(team, product, wanted);
    if ((await reader.nextNumber(team, product)) < wanted) throw changed("Apple did not keep the new build number.");
  }

  async function setAudience(team, product, workflow, audience) {
    const { content, stage } = await ownWorkflow(team, product, workflow);
    if (stage !== "archive") throw changed("The workflow was changed in the meantime.");
    await writer.putWorkflow(team, product, workflow, withAudience(content, audience));
    if ((await ownWorkflow(team, product, workflow)).audience !== audience) throw changed("Apple did not keep the choice of testers.");
  }

  async function setUp(shown, groupId, progress = () => {}) {
    journal.note("Set up Xcode Cloud");
    const input = { ...shown.input, groupId };
    const state = await confirmUnchanged(shown, input, "setup");
    if (assess(state).askGroup) throw new StopError("Pick a TestFlight group first.");
    const team = input.teamId;
    const groupIds = state.groupChoice.groups.map((g) => g.id);
    let product = state.product?.id ?? null;
    let workflow = state.workflow?.id ?? null;

    const freshContent = async () => {
      const w = await findWorkflow(team, product);
      if (w.workflow || w.foreign) throw changed(`A workflow named “${CONFIG.workflowName}” has appeared.`);
      const repos = await reader.productRepositories(team, product);
      const own = repos.filter((r) => repositoryMatch(r, input.owner) === "match");
      const repo = repos.length === 1 ? repos[0] : own.length === 1 ? own[0] : null;
      if (!repo) throw changed("Apple does not name the repository for this app yet.");
      if (repositoryMatch(repo, input.owner) === "other") throw changed("Xcode Cloud is connected to another repository.");
      const content = newWorkflow({ repoId: repo.repo.id, ...(await reader.defaultVersions(team)), uuid });
      return withVariables(content, state.identifier, uuid);
    };
    const checkGroups = async () => {
      const now = (await reader.internalGroups(state.appId)).map((g) => g.id);
      if (!groupIds.length || !groupIds.every((g) => now.includes(g))) throw changed("The TestFlight group is no longer there.");
    };

    const run = {
      "create-product": async () => {
        product = await writer.createProduct(team, { handle: state.handle, name: state.app.name });
      },
      // Building first, then the app, then archiving is the order Xcode uses. Whether it is needed is not known.
      "create-build-workflow": async () => {
        const content = await freshContent();
        workflow = uuid();
        await writer.putWorkflow(team, product, workflow, content);
      },
      "link-app": async () => {
        const now = (await reader.products(team)).find((p) => p.id === product);
        if (!now) throw changed("Apple does not list the new Xcode Cloud entry yet.");
        if (now.bundle_id || now.app_id) throw changed("The Xcode Cloud entry is already connected to an app.");
        await ownWorkflow(team, product, workflow);
        await writer.linkApp(team, product, state.app);
        const after = (await reader.products(team)).find((p) => p.id === product);
        if (after?.bundle_id !== state.app.bundleId) throw changed("Apple does not show the app as connected yet.");
      },
      "set-build-number": () => raiseNumber(team, product, state.appId),
      "create-workflow": async () => {
        const content = await freshContent();
        await checkGroups();
        workflow = uuid();
        await writer.putWorkflow(team, product, workflow, withGroups(toArchive(content, state.audience), groupIds, uuid));
      },
      "archive-workflow": async () => {
        const { content, stage } = await ownWorkflow(team, product, workflow);
        if (stage !== "build") throw changed("The workflow was changed in the meantime.");
        await writer.putWorkflow(team, product, workflow, withVariables(toArchive(content, state.audience), state.identifier, uuid));
      },
      "set-audience": () => setAudience(team, product, workflow, state.audience),
      "add-group": async () => {
        await checkGroups();
        const { content, stage, hasGroup } = await ownWorkflow(team, product, workflow);
        if (stage !== "archive" || hasGroup) throw changed("The workflow was changed in the meantime.");
        await writer.putWorkflow(team, product, workflow, withGroups(content, groupIds, uuid));
      }
    };

    await runSteps(assess(state).setup, run, state, progress);
    const end = await ownWorkflow(team, product, workflow);
    if (end.stage !== "archive" || !end.hasGroup || end.audience !== state.audience) throw changed("Apple accepted the setup, but the workflow does not look finished.");
  }

  async function startBuild(shown, progress = () => {}) {
    journal.note("Start a build");
    const state = await confirmUnchanged(shown, shown.input, "start");
    const { input, plan } = state;
    const team = input.teamId;
    const product = state.product.id;
    const workflow = state.workflow.id;
    if (!isBuildable(plan)) throw changed("This branch cannot be built.");

    const run = {
      "set-variables": async () => {
        const { content } = await ownWorkflow(team, product, workflow);
        await writer.putWorkflow(team, product, workflow, withVariables(content, wantedVariables(state), uuid));
      },
      "set-build-number": () => raiseNumber(team, product, state.appId),
      "set-audience": () => setAudience(team, product, workflow, state.audience),
      "start-build": async () => {
        // A build uses what the workflow holds, so the saved choice is confirmed right before the start.
        const { content, stage, audience, hasGroup } = await ownWorkflow(team, product, workflow);
        if (stage !== "archive" || !hasGroup || content.disabled) throw changed("The workflow was changed in the meantime.");
        if (audience !== state.audience) throw changed("The workflow is not set for the testers you were shown. No build was started.");
        if (!variablesMatch(content, wantedVariables(state))) throw changed("The workflow does not hold the branch or bundle id you were shown. No build was started.");
        await writer.startBuild(team, product, uuid(), workflow, plan.startBranch);
      }
    };
    await runSteps(assess(state).start, run, state, progress);
  }

  return { loadTeams, check, connectPage, setUp, startBuild, note: journal.note, report: journal.text };
}
