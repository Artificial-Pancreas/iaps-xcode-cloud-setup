import { CONFIG } from "./config.js";

// Pure decisions: no network, no page.

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isEmpty = (v) =>
  v === null || v === undefined || v === false || (typeof v === "object" && Object.keys(v).length === 0);

/* ---- what the user types ---- */

// Accepts a bare name, "@name" or a pasted github.com address.
export function cleanOwner(text) {
  const t = String(text ?? "").trim();
  const name = t.replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "").replace(/^@/, "").split("/")[0];
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/.test(name) ? name : null;
}

// Git's own rules for branch names, limited to printable ASCII.
export function cleanBranch(text) {
  const t = String(text ?? "").trim();
  const ok =
    /^[A-Za-z0-9_][!-~]*$/.test(t) &&
    !/[~^:?*[\\"'`$;&|<>(){}]|\.\.|\/\/|\/\.|[/.]$|\.lock(\/|$)/.test(t);
  return ok ? t : null;
}

export function cleanBundleId(text) {
  const t = String(text ?? "").trim();
  return /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(t) ? t : null;
}

export const defaultBundleId = (appleTeamId) => `ru.artpancreas.${appleTeamId}.FreeAPS`;

/* ---- build numbers ---- */

// Highest whole number among TestFlight build versions; 0 for none, null if one is unreadable.
export function highestBuild(versions) {
  let highest = 0;
  for (const v of versions) {
    const m = /^\d+/.exec(typeof v === "string" ? v : "");
    if (!m || !Number.isSafeInteger(Number(m[0]))) return null;
    highest = Math.max(highest, Number(m[0]));
  }
  return highest;
}

// The number to write, or null when nothing must be written. Only ever raises the value.
export function nextBuildNumber(highest, current) {
  const wanted = highest + 1;
  return wanted > 1 && wanted > current ? wanted : null;
}

/* ---- branch plan ---- */

export function orderCarriers(names) {
  const first = CONFIG.carrierOrder.filter((n) => names.includes(n));
  return [...first, ...names.filter((n) => !first.includes(n))];
}

const directPlan = (branch, fork) => ({
  kind: "direct",
  startBranch: branch,
  codeBranch: branch,
  codeRepo: fork,
  variables: { IAPS_BRANCH: null, IAPS_REPOSITORY: null }
});

const carrierPlan = (branch, fork, carrier, fromUpstream) => {
  const upstream = `${CONFIG.upstreamOwner}/${CONFIG.repo}`;
  return {
    kind: "carrier",
    startBranch: carrier,
    codeBranch: branch,
    codeRepo: fromUpstream ? upstream : fork,
    variables: { IAPS_BRANCH: branch, IAPS_REPOSITORY: fromUpstream ? upstream : null }
  };
};

// facts: { owner, branch, fork, forkHasBranch, branchHasScript, upstreamHasBranch, carrier, why }
// The answers are true, false or null (GitHub did not say). `carrier` is a name, false or null.
export function planBranch(facts) {
  const { owner, branch } = facts;
  const fork = `${owner}/${CONFIG.repo}`;
  const unknown = { kind: "unknown", why: facts.why || "GitHub gave no clear answer" };
  if (facts.fork === false) return { kind: "no-fork" };
  if (facts.fork !== true || typeof facts.forkHasBranch !== "boolean") return unknown;
  if (facts.forkHasBranch) {
    if (typeof facts.branchHasScript !== "boolean") return unknown;
    if (facts.branchHasScript) return directPlan(branch, fork);
  } else {
    if (typeof facts.upstreamHasBranch !== "boolean") return unknown;
    if (!facts.upstreamHasBranch) return { kind: "no-branch" };
  }
  if (facts.carrier === false) return { kind: "no-script" };
  if (!facts.carrier) return unknown;
  return carrierPlan(branch, fork, facts.carrier, !facts.forkHasBranch);
}

// Used only when GitHub cannot be asked: the user says which branch has the build script.
export function manualPlan({ owner, branch, startBranch, fromUpstream }) {
  const fork = `${owner}/${CONFIG.repo}`;
  const plan =
    startBranch === branch && !fromUpstream
      ? directPlan(branch, fork)
      : carrierPlan(branch, fork, startBranch, fromUpstream);
  return { ...plan, manual: true };
}

export const isBuildable = (plan) => plan.kind === "direct" || plan.kind === "carrier";

/* ---- workflow variables ---- */

export function variablesMatch(content, wanted) {
  return Object.entries(wanted).every(([name, value]) => {
    const found = content.environment_variables.filter((v) => v.name === name);
    if (value === null) return found.length === 0;
    return found.length === 1 && found[0].value?.plaintext === value;
  });
}

// Returns a copy with only the named variables changed. null removes one.
// Every other field and variable, known or not, is carried over as it came.
export function withVariables(content, wanted, uuid) {
  const left = { ...wanted };
  const list = [];
  for (const v of content.environment_variables) {
    if (!Object.hasOwn(wanted, v.name)) {
      list.push(v);
    } else if (typeof left[v.name] === "string") {
      list.push({ ...v, value: { plaintext: left[v.name] } });
      left[v.name] = null;
    }
  }
  for (const [name, value] of Object.entries(left)) {
    if (typeof value === "string") list.push({ id: uuid(), name, value: { plaintext: value } });
  }
  return { ...content, environment_variables: list };
}

// Without APP_IDENTIFIER the build script uses the default bundle id, whatever app the workflow belongs to.
export const identifierVariable = (bundleId, appleTeamId) => ({
  APP_IDENTIFIER: bundleId === defaultBundleId(appleTeamId) ? null : bundleId
});

// Everything the workflow must hold for the build that was shown.
export const wantedVariables = (state) => ({ ...state.plan.variables, ...state.identifier });

export function currentVariables(content) {
  const read = (name) => {
    const v = content.environment_variables.find((e) => e.name === name);
    return v ? (v.value?.plaintext ?? "(hidden)") : null;
  };
  return { branch: read("IAPS_BRANCH"), repository: read("IAPS_REPOSITORY"), identifier: read("APP_IDENTIFIER") };
}

/* ---- the workflow ---- */

// Who the builds can be given to, by Apple's value in the archive action. The external one is known
// from one source only.
const DISTRIBUTION = { internal: "testFlightInternalOnly", external: "testFlightExternalAndAppStore" };

export const cleanAudience = (v) => (Object.hasOwn(DISTRIBUTION, v) ? v : null);

const buildAction = (id) => ({
  id,
  action_type: "build",
  default_name: "Build - iOS",
  scheme: CONFIG.scheme,
  platform: { name: "iOS" },
  is_required: true,
  archive_config: { distribution_type: "none" },
  destination_config: { destination_type: "any_iOS_device" }
});

const archiveAction = (id) => ({
  id,
  action_type: "archive",
  default_name: "Archive - iOS",
  scheme: CONFIG.scheme,
  platform: { name: "iOS" },
  is_required: true,
  archive_config: { distribution_type: DISTRIBUTION.internal }
});

export function newWorkflow({ repoId, xcodeVersion, macosVersion, uuid }) {
  return {
    name: CONFIG.workflowName,
    description: CONFIG.workflowDescription,
    disabled: false,
    locked: false,
    clean: true,
    repo: repoId,
    container_file_path: CONFIG.workspace,
    xcode_version: xcodeVersion,
    macos_version: macosVersion,
    start_conditions: {
      manual: { branch: { branch: { kind: "branch", is_all_match: true, patterns: [] } } }
    },
    actions: [buildAction(uuid())],
    post_actions: [],
    product_environment_variables: [],
    environment_variables: []
  };
}

// apple-calls.md says that external testing needs a locked workflow. The lock is not taken off again,
// because someone may have set it on purpose.
export const withAudience = (content, audience) => ({
  ...content,
  locked: audience === "external" ? true : content.locked,
  actions: content.actions.map((a) => ({ ...a, archive_config: { ...a.archive_config, distribution_type: DISTRIBUTION[audience] } }))
});

export const toArchive = (content, audience) => withAudience({ ...content, actions: [archiveAction(content.actions[0].id)] }, audience);

export const withGroups = (content, groupIds, uuid) => ({
  ...content,
  post_actions: [
    ...content.post_actions,
    {
      id: uuid(),
      name: "TestFlight Internal Testing - iOS",
      type: "testFlight_internal",
      deployment_config: {
        archive_action_id: content.actions[0].id,
        testflight_deployment_ids: { beta_group_ids: groupIds, beta_tester_ids: [] }
      }
    }
  ]
});

// Compares a workflow named like ours with what this tool writes. Settings a user may change on
// Apple's site without changing what is built (Xcode version, lock, extra variables) are ignored.
export function recogniseWorkflow(content) {
  const differences = [];
  const expect = (ok, text) => ok || differences.push(text);
  const actions = Array.isArray(content.actions) ? content.actions : [];
  const action = isObject(actions[0]) ? actions[0] : {};
  const stage = { archive: "archive", build: "build" }[action.action_type] ?? null;
  const type = action.archive_config?.distribution_type;
  const audience = stage === "archive" ? (Object.keys(DISTRIBUTION).find((k) => DISTRIBUTION[k] === type) ?? null) : null;
  const starts = isObject(content.start_conditions) ? content.start_conditions : {};
  const manual = starts.manual?.branch?.branch;

  expect(content.name === CONFIG.workflowName, "its name");
  expect(content.description === CONFIG.workflowDescription, "its description");
  expect(content.container_file_path === CONFIG.workspace, "the workspace it builds");
  expect(actions.length === 1 && stage !== null, "its list of actions");
  expect(action.scheme === CONFIG.scheme && action.platform?.name === "iOS", "the scheme or platform");
  expect(stage !== "archive" || audience !== null, "how the app is distributed");
  expect(
    manual?.is_all_match === true && Object.entries(starts).every(([k, v]) => k === "manual" || isEmpty(v)),
    "when it starts"
  );

  const groupIds = (Array.isArray(content.post_actions) ? content.post_actions : [])
    .filter((p) => p?.type === "testFlight_internal" && p.deployment_config?.archive_action_id === action.id)
    .flatMap((p) => p.deployment_config?.testflight_deployment_ids?.beta_group_ids ?? []);
  return { ours: differences.length === 0, differences, stage, audience, hasGroup: groupIds.length > 0 };
}

/* ---- other choices ---- */

// groups: [{ id, name, allBuilds }], internal ones only.
export function chooseGroups(groups, pickedId) {
  const picked = groups.filter((g) => g.id === pickedId);
  if (picked.length) return { kind: "chosen", groups: picked };
  const all = groups.filter((g) => g.allBuilds);
  if (all.length) return { kind: "chosen", groups: all };
  if (groups.length === 1) return { kind: "chosen", groups };
  return { kind: groups.length ? "ask" : "none", groups };
}

// Only `repo.id` of this answer is documented. Any GitHub address found anywhere inside the entry
// is compared with the fork; without one the result is "unknown" and the user is told.
export function repositoryMatch(entry, owner) {
  const found = new Set();
  const visit = (v, depth) => {
    if (typeof v === "string") {
      const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(v);
      if (m) found.add(`${m[1]}/${m[2]}`.toLowerCase());
    } else if (v && typeof v === "object" && depth < 6) {
      Object.values(v).forEach((x) => visit(x, depth + 1));
    }
  };
  visit(entry, 0);
  if (!found.size) return "unknown";
  return found.has(`${owner}/${CONFIG.repo}`.toLowerCase()) ? "match" : "other";
}

// Unfinished products carry the app's name and no app; see "States to report" in apple-calls.md.
export function findProduct(items, app) {
  const linked = items.filter((p) => p.bundle_id === app.bundleId);
  const unfinished = items.filter((p) => !p.bundle_id && !p.app_id && p.name === app.name);
  const pool = linked.length ? linked : unfinished;
  if (pool.length > 1) return { kind: "several" };
  if (pool.length === 1) return { kind: "found", id: pool[0].id, linked: linked.length === 1 };
  // The call has no known paging, so a full page may hide the product.
  return { kind: items.length >= 100 ? "too-many" : "none" };
}

/* ---- what the buttons would do ---- */

export function setupSteps(state) {
  const { product, workflow } = state;
  const linked = Boolean(product?.linked);
  const steps = [];
  if (!product) steps.push("create-product");
  if (!workflow && !linked) steps.push("create-build-workflow");
  if (!linked) steps.push("link-app");
  if (!workflow && linked) steps.push("create-workflow");
  if (workflow ? workflow.stage === "build" : !linked) steps.push("archive-workflow");
  else if (workflow && !workflow.hasGroup && workflow.audience !== state.audience) steps.push("set-audience");
  if (workflow ? !workflow.hasGroup : !linked) steps.push("add-group");
  if (!steps.length) return steps;
  // The number is set before anything that can upload exists.
  if (nextBuildNumber(state.highest, state.nextNumber ?? 1) !== null) {
    const at = steps.findIndex((s) => ["create-workflow", "archive-workflow", "set-audience", "add-group"].includes(s));
    steps.splice(at < 0 ? steps.length : at, 0, "set-build-number");
  }
  return steps;
}

export function startSteps(state) {
  const steps = [];
  if (!variablesMatch(state.workflow.content, wantedVariables(state))) steps.push("set-variables");
  if (state.workflow.audience !== state.audience) steps.push("set-audience");
  if (nextBuildNumber(state.highest, state.nextNumber) !== null) steps.push("set-build-number");
  return [...steps, "start-build"];
}

// How the bundle id saved in the workflow would change, or null if it stays.
function identifierChange(state) {
  if (!state.workflow || variablesMatch(state.workflow.content, state.identifier)) return null;
  const now = currentVariables(state.workflow.content).identifier;
  const wanted = state.identifier.APP_IDENTIFIER;
  if (!wanted) return `remove the bundle id ${now} saved in the workflow, so that the default ${state.bundleId} is used`;
  return `save the bundle id ${wanted} in the workflow${now ? ` instead of ${now}` : ""}`;
}

const sentence = (s) => s[0].toUpperCase() + s.slice(1);

export function identifierText(state) {
  return state.identifier.APP_IDENTIFIER
    ? `It gets the bundle id ${state.bundleId}. This is not the default of iAPS, so the workflow carries it in the variable APP_IDENTIFIER.`
    : `It gets the bundle id ${state.bundleId}, the default of iAPS for your team. No variable is needed for it.`;
}

const AUDIENCE_TEXT = {
  internal: "Builds are for internal testers only.",
  external: "Builds can go to internal and external testers. They reach the internal group by themselves; you add them to an external group by hand in App Store Connect."
};

export function stepText(step, state) {
  const n = state.highest + 1;
  const names = state.groupChoice.kind === "chosen" ? state.groupChoice.groups.map((g) => `“${g.name}”`).join(", ") : "";
  const group = names ? `the TestFlight group ${names}` : "the TestFlight group you pick below";
  const p = state.plan;
  const custom = state.identifier.APP_IDENTIFIER;
  const withId = custom ? `, with the bundle id ${custom} saved in it` : "";
  const change = identifierChange(state);
  const external = state.audience === "external";
  const kind = external ? "TestFlight builds for internal and external testers" : "TestFlight builds for internal testers";
  const lock = external ? ", and lock it, so that only an Admin or App Manager can change or start it" : "";
  switch (step) {
    case "create-product":
      return `Turn on Xcode Cloud for “${state.app.name}” with the code in ${state.fork}`;
    case "create-build-workflow":
      return `Add a workflow named “${CONFIG.workflowName}”, first in a form that only compiles${withId}`;
    case "link-app":
      return `Connect it to your existing app ${state.app.bundleId}`;
    case "set-build-number":
      return `Set the next build number to ${n}, because TestFlight already has ${state.highest}`;
    case "create-workflow":
      return `Add a workflow named “${CONFIG.workflowName}” that makes ${kind}, only when you ask, and sends them to ${group}${withId}${lock}`;
    case "archive-workflow":
      return `Switch that workflow to making ${kind}, only when you ask${change ? `, and ${change}` : ""}${lock}`;
    case "add-group":
      return `Send its finished builds to ${group}`;
    case "set-variables":
      return sentence(
        [
          variablesMatch(state.workflow.content, p.variables)
            ? null
            : p.kind === "direct"
              ? "clear the branch choice saved in the workflow, so that the started branch itself is built"
              : `save the choice in the workflow: build “${p.codeBranch}” from ${p.codeRepo}`,
          change
        ].filter(Boolean).join("; ")
      );
    case "set-audience":
      return `Change the workflow so that ${external ? "builds can be given to external testers" : "builds are for internal testers only"}${lock}`;
    case "start-build":
      return `Start a build from branch “${p.startBranch}” of ${state.fork}`;
  }
}

export function planText(state) {
  const { plan, fork, branch } = state;
  const upstream = `${CONFIG.upstreamOwner}/${CONFIG.repo}`;
  switch (plan.kind) {
    case "direct":
      return `The app will be built from branch “${branch}” of ${plan.codeRepo}.`;
    case "carrier":
      return (
        `The app will be built from branch “${plan.codeBranch}” of ${plan.codeRepo}. ` +
        `Xcode Cloud starts on your branch “${plan.startBranch}”, which has the build script, and the script then switches to that code. ` +
        `This choice is saved in the workflow and stays until you change it here.`
      );
    case "no-fork":
      return `GitHub shows no public repository ${fork}. Check the user name. ${state.connected ? "If your fork is private, say below which of its branches has the folder ci_scripts." : "A private fork cannot be checked here."}`;
    case "no-branch":
      return `There is no branch “${branch}” in ${fork} or in ${upstream}. Check the spelling, including capital letters.`;
    case "no-script":
      return `No branch of ${fork} has the Xcode Cloud build script yet. On GitHub, open your fork, pick the branch dev, press “Sync fork” and check again. If dev is missing, create it from the original repository.`;
    default:
      return `GitHub could not be asked about your branches (${plan.why}). Try again later, or say below which branch of your fork has the folder ci_scripts.`;
  }
}

const differs = (a, b) => a.toLowerCase() !== b.toLowerCase();

// Set when Apple has the user linked to another GitHub account than the fork's owner.
export function accountMismatch(state) {
  const known = state?.link?.username;
  if (!known || !differs(known, state.input.owner)) return null;
  return { known, owner: state.input.owner, fork: state.fork, ownerKind: state.ownerKind, linked: state.link.connected !== false };
}

// The explanation and the steps that solved this on a real account.
export function accountHelp({ known, owner, fork, ownerKind, linked }) {
  const why = {
    user: `Apple accepts only an admin of the fork, and for a personal fork that is ${owner} alone.`,
    organization: `${owner} is an organization. If ${known} is an admin of the fork there, all is well. If not:`
  }[ownerKind] ?? `Apple accepts only an admin of the fork. If ${known} is not one:`;
  const steps = [
    `Sign in to GitHub as ${known}. Open Settings → Applications → Authorized GitHub Apps → Xcode Cloud, and press Revoke.`,
    `Sign out, then sign in to GitHub in this browser as ${ownerKind === "user" ? owner : `an admin of ${fork}`}.`,
    "Press Connect GitHub here. Look at which account GitHub shows before you authorize.",
    "Come back and press Check."
  ];
  return {
    intro: `Apple knows you on GitHub as ${known}, but the fork belongs to ${owner}. ${why}`,
    steps: linked ? steps : steps.slice(1),
    caution:
      "A password manager can sign you in to GitHub with another account without you noticing, and cancelling halfway still links that account." +
      (linked ? ` If ${known} is used for Xcode Cloud by another team, revoking can interrupt that until it is connected again.` : "")
  };
}

// For a refusal without a known cause.
export const RIGHTS_CHECKS = [
  "On GitHub open Settings → Applications → Installed GitHub Apps → Xcode Cloud → Configure, in the account that owns the fork. The fork must be listed under Repository access.",
  "Press Check here and look at “GitHub and Apple”. The GitHub name Apple has for you must be the owner of the fork, or an admin of it.",
  "After Check press Connect GitHub again, and finish every page until Apple says that it is connected.",
  "Wait a minute, press Check and try again."
];

// What Apple says about GitHub, in plain words. `link` comes from gitHubLink.
export function linkText(link) {
  if (link.problem) return [`Whether Apple has you connected to GitHub could not be read (${link.problem}).`];
  const say = (v, yes, no, unknown) => (v === true ? yes : v === false ? no : unknown);
  const lines = [
    say(link.registered, "Apple has GitHub registered for this team.", "Apple does not have GitHub registered for this team.", "Apple does not say whether GitHub is registered for this team."),
    say(link.connected, "Apple says you are connected to GitHub.", "Apple says you are not connected to GitHub.", "Apple does not say whether you are connected to GitHub."),
    link.username ? `GitHub name Apple has for you: ${link.username}.` : "Apple gives no GitHub name for you."
  ];
  if (link.status) lines.push(`Connection status: ${link.status}.`);
  else if (link.statusProblem) lines.push(`Connection status could not be read (${link.statusProblem}).`);
  if (link.connected === false) {
    lines.push("Finish Connect GitHub first, including the page where GitHub asks you to authorize Xcode Cloud. Giving access to the repository alone is not enough. Until then Apple will probably refuse the setup.");
  }
  return lines;
}

// Turns a state from Check into everything the form shows.
export function assess(state) {
  const facts = [];
  const blockers = [];
  const notes = [];
  const out = { facts, blockers, notes, build: planText(state), github: [], account: null, connect: null, setup: null, start: null, askGroup: false, askManual: false };
  const { product, workflow, plan } = state;

  if (!state.app) {
    blockers.push(`This team has no app with the bundle id ${state.bundleId}. ${state.existingId ? `It does have ${state.existingId}. If that is the app you use, enter it above and check again.` : "This tool works only with an app you already build. Enter the bundle id your app has in TestFlight; it may start with something other than “ru.”."}`);
    return out;
  }
  out.build += ` ${identifierText(state)} ${AUDIENCE_TEXT[state.audience]}`;
  facts.push(`App: ${state.app.name} (${state.bundleId}). Highest build in TestFlight: ${state.highest || "none"}.`);
  facts.push(
    state.connected
      ? `GitHub: Xcode Cloud can read ${state.fork}.`
      : `GitHub: Xcode Cloud cannot read ${state.fork} yet.${state.connectDetail ? ` Apple says: ${state.connectDetail}` : ""}`
  );
  if (state.link) out.github = linkText(state.link);
  out.account = accountMismatch(state);
  const wrongAccount = out.account?.ownerKind === "user";
  // "needed" when something is missing; "again" while Apple can still refuse the fork.
  if (!state.connected || state.link?.connected === false || state.link?.registered === false || wrongAccount) out.connect = "needed";
  else if (!product || out.account) out.connect = "again";

  if (state.productProblem === "several") blockers.push("Xcode Cloud lists more than one entry for this app. The tool cannot tell which one to use and changes nothing.");
  if (state.productProblem === "too-many") blockers.push("This team has so many Xcode Cloud entries that yours may be missing from Apple's list. The tool changes nothing.");
  if (!product) facts.push("Xcode Cloud: not set up for this app.");
  else if (!product.linked) facts.push("Xcode Cloud: an earlier setup stopped halfway. It can be continued.");
  else facts.push(`Xcode Cloud: turned on. Next build number: ${state.nextNumber}.`);

  if (state.otherWorkflows.length) notes.push(`These other workflows are left alone: ${state.otherWorkflows.join(", ")}.`);
  if (state.foreign) {
    blockers.push(`There is a workflow named “${CONFIG.workflowName}” that this tool would not have made. Different: ${state.foreign.join(", ")}. The tool will not touch it. Rename it in App Store Connect, then check again.`);
  } else if (workflow) {
    const v = currentVariables(workflow.content);
    facts.push(
      `Workflow “${CONFIG.workflowName}”: ${workflow.stage === "archive" && workflow.hasGroup ? "ready" : "not finished"}. ` +
        (v.branch ? `Saved choice: branch “${v.branch}” from ${v.repository ?? "your fork"}.` : v.repository ? `Saved repository without a branch: ${v.repository}.` : "No saved branch choice.") +
        (v.identifier ? ` Saved bundle id: ${v.identifier}.` : " No saved bundle id: the default is used.")
    );
    if (workflow.content.locked) notes.push("The workflow is locked: only an Admin or App Manager can change or start it.");
    if (!isEmpty(workflow.content.product_environment_variables)) notes.push("The workflow also uses shared variables. This tool does not read them.");
  } else if (product) {
    facts.push(`Workflow “${CONFIG.workflowName}”: missing.`);
  }

  if (state.repository === "other") blockers.push(`Xcode Cloud for this app is connected to another repository, not to ${state.fork}. The tool changes nothing.`);
  if (state.repository === "unknown") notes.push(`Apple's answer does not show which repository Xcode Cloud uses for this app. Make sure in App Store Connect that it is ${state.fork}.`);
  if (state.issues.length) blockers.push(`Apple refuses to set up this repository: ${JSON.stringify(state.issues).slice(0, 400)}`);

  // A private fork that Apple can read is invisible to GitHub's public API.
  out.askManual = plan.kind === "unknown" || plan.manual === true || (plan.kind === "no-fork" && state.connected);
  if (plan.manual) notes.push("GitHub could not be asked. The build relies on what you entered below; nothing has confirmed it.");
  if (blockers.length) return out;
  if (!state.connected) return out;

  const steps = setupSteps(state);
  if (steps.length) {
    if (wrongAccount) {
      blockers.push(`Set up is not offered while Apple knows you as ${out.account.known}, because Apple would refuse it. Follow the steps under “GitHub and Apple”.`);
      return out;
    }
    const needsGroup = steps.includes("create-workflow") || steps.includes("add-group");
    if (needsGroup && state.groupChoice.kind === "none") {
      blockers.push("The app has no internal TestFlight group. In App Store Connect open the app, then TestFlight, press + beside Internal Testing, add yourself, and check again.");
      return out;
    }
    out.askGroup = needsGroup && state.groupChoice.kind === "ask";
    out.setup = steps;
    return out;
  }
  if (workflow.content.disabled) {
    blockers.push("The workflow is switched off. Switch it on in App Store Connect, then check again.");
    return out;
  }
  if (isBuildable(plan)) out.start = startSteps(state);
  return out;
}
