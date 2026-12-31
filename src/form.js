import { CONFIG } from "./config.js";
import { StopError, isRightsRefusal } from "./apple.js";
import { RIGHTS_CHECKS, accountHelp, accountMismatch, assess, chooseGroups, cleanAudience, cleanBranch, cleanBundleId, cleanOwner, defaultBundleId, planText, stepText } from "./plan.js";

export const HOST_ID = "iaps-xcode-cloud-form";
const STORE = "iaps-xcode-cloud.";

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.back { position: fixed; inset: 0; z-index: 2147483647; background: rgba(0,0,0,.45); overflow: auto; padding: 12px;
  font: 16px/1.45 -apple-system, system-ui, sans-serif; color: #1c1c1e; }
.card { max-width: 560px; margin: 0 auto; background: #fff; border-radius: 14px; padding: 16px; }
h1 { font-size: 20px; margin: 0; } h2 { font-size: 16px; margin: 16px 0 4px; }
.top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
label { display: block; margin-top: 10px; font-size: 14px; color: #48484a; }
input[type=text], select { display: block; width: 100%; font: inherit; color: #1c1c1e; background: #fff; padding: 9px; margin-top: 3px; border: 1px solid #aeaeb2; border-radius: 8px; }
button, .link { display: block; width: 100%; margin-top: 10px; padding: 12px; font: inherit; font-weight: 600; text-align: center; text-decoration: none; border: 0; border-radius: 10px; background: #0062cc; color: #fff; cursor: pointer; }
button.quiet { background: #e5e5ea; color: #1c1c1e; } .top button { width: auto; margin: 0; padding: 8px 12px; }
button:disabled { opacity: .45; } [hidden] { display: none !important; }
ul, ol { margin: 4px 0; padding-left: 22px; } p { margin: 8px 0; }
.box { padding: 10px; border-radius: 10px; margin-top: 10px; background: #f2f2f7; }
.bad { background: #ffe5e3; } .good { background: #e1f5e6; }
textarea { display: block; width: 100%; height: 150px; margin-top: 8px; font: 12px/1.4 ui-monospace, monospace; color: #1c1c1e; background: #fff; border: 1px solid #aeaeb2; border-radius: 8px; }
.small { font-size: 13px; color: #636366; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; margin: 6px 0 0; }
`;

export function openForm({ document, storage, flow, owner = "", browser = "unknown", copy, onClose = () => {} }) {
  const h = (tag, props = {}, ...children) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "onclick" || k === "oninput" || k === "onchange") e.addEventListener(k.slice(2), v);
      else e[k] = v;
    }
    e.append(...children);
    return e;
  };
  const load = (key) => {
    try { return storage?.getItem(STORE + key) ?? ""; } catch { return ""; }
  };
  const save = (key, value) => {
    try { storage?.setItem(STORE + key, value); } catch { /* The form works without it. */ }
  };

  let teams = [];
  let state = null;
  let manual = null;
  let ownBundleId = false;
  let ownAudience = false;
  let busy = false;

  const plain = { type: "text", autocapitalize: "none", autocomplete: "off", spellcheck: false };
  const field = (id, props) => h("input", { id, ...plain, ...props });
  const teamBox = h("select", { id: "team", onchange: () => { ownBundleId = false; fillFromTeam(); forget(); } });
  const ownerBox = field("owner", { value: cleanOwner(owner) ?? load("owner"), placeholder: "your GitHub name", oninput: () => forget() });
  const branchBox = field("branch", { value: load("branch") || "main", oninput: () => forget() });
  const bundleBox = field("bundle", { value: "", oninput: () => { ownBundleId = true; ownAudience = false; forget(); } });
  const audienceBox = h("select", { id: "audience", onchange: () => { ownAudience = true; forget(); } },
    h("option", { value: "internal" }, "internal testers only (recommended)"),
    h("option", { value: "external" }, "internal and external testers"));
  audienceBox.value = "internal";
  const teamLabel = h("label", { hidden: true }, "Team", teamBox);
  const checkButton = h("button", { id: "check", onclick: () => act(runCheck) }, "Check (changes nothing)");
  const closeButton = h("button", { id: "close", className: "quiet", onclick: () => close() }, "Close");
  const result = h("div", { id: "result" });
  const log = h("div", { id: "log" });

  const reportBox = h("textarea", { id: "report", readOnly: true });
  const copyButton = h("button", { id: "copy", className: "quiet", onclick: () => copyReport() }, "Copy details");
  const details = h("div", { id: "details", hidden: true },
    h("h2", {}, "If you need help"),
    h("p", { className: "small" }, "This text describes what the tool did, for you to send to the iAPS developers. It holds the tool version, date, browser, the steps, the address and result of each request to Apple, and Apple's answers about GitHub. GitHub names and the branch are readable. Team ids and names, emails, tokens and other ids are masked, but look through it before you send it. Nothing is sent by the tool."),
    copyButton, reportBox);

  const sheet = h("div", { className: "back" },
    h("div", { className: "card" },
      h("div", { className: "top" }, h("h1", {}, "iAPS on Xcode Cloud"), closeButton),
      h("p", {}, "Check looks at your account and your fork. Nothing is changed until you press a button that says so."),
      teamLabel,
      h("label", {}, `GitHub user name (owner of the ${CONFIG.repo} fork)`, ownerBox),
      h("label", {}, "Branch to build", branchBox),
      h("label", {}, "Bundle id of your app, as in TestFlight", bundleBox),
      h("label", {}, "Builds for", audienceBox),
      h("p", { className: "small" }, "Internal testers are people in your App Store Connect team. For others, choose the second. You then add each build to your external group by hand in App Store Connect, and Apple reviews the first build of a version before they get it."),
      checkButton, log, result, details,
      h("p", { className: "small", id: "version" }, `Version ${CONFIG.version}`)));

  const host = h("div", { id: HOST_ID });
  const root = host.attachShadow({ mode: "open" });
  // A constructed sheet is not subject to the page's rules for inline styles.
  try {
    const view = document.defaultView ?? globalThis;
    const css = new view.CSSStyleSheet();
    css.replaceSync(CSS);
    root.adoptedStyleSheets = [css];
  } catch {
    root.append(h("style", { textContent: CSS }));
  }
  root.append(sheet);
  // Typing here must not trigger the page's own key handling.
  for (const type of ["keydown", "keypress", "keyup"]) host.addEventListener(type, (e) => e.stopPropagation());
  document.documentElement.append(host);

  function close() {
    if (busy) return;
    host.remove();
    onClose();
  }

  function forget() {
    state = null;
    manual = null;
    result.replaceChildren();
  }

  const savedBundleId = (team) => cleanBundleId(load(`bundle.${team.appleId}`));

  const savedAudience = (team) => cleanAudience(load(`testers.${team.appleId}`));

  function fillFromTeam() {
    const team = teams.find((t) => t.id === teamBox.value);
    if (!team) return;
    ownAudience = false;
    audienceBox.value = savedAudience(team) ?? "internal";
    if (!ownBundleId) bundleBox.value = savedBundleId(team) || defaultBundleId(team.appleId);
  }

  const say = (kind, ...content) => log.append(h("div", { className: `box ${kind}` }, ...content));

  function showReport() {
    reportBox.value = flow.report({ version: CONFIG.version, date: new Date().toISOString(), browser });
    copyButton.textContent = "Copy details";
    details.hidden = false;
  }

  async function copyReport() {
    try {
      await copy(reportBox.value);
      copyButton.textContent = "Copied";
    } catch {
      reportBox.focus();
      reportBox.select();
      copyButton.textContent = "Copying was refused. Copy the text below by hand";
    }
  }

  // What to do about GitHub rights: the known cause if the accounts differ, else the general checks.
  function advice(account) {
    if (!account) return [h("p", {}, "Go through these in order:"), numbered(RIGHTS_CHECKS)];
    const help = accountHelp(account);
    return [h("p", {}, help.intro), numbered(help.steps), h("p", { className: "small" }, help.caution)];
  }

  function explain(e, account) {
    const parts = [h("p", {}, e instanceof StopError ? e.message : `Fault in this tool: ${e?.message ?? e}`)];
    if (isRightsRefusal(e?.appleMessage)) {
      parts.push(
        h("p", {}, "Apple does not accept the GitHub rights it has for your fork. ",
          e.stepsDone ? "The steps marked as done stay; this one was not made." : "Nothing was created."),
        ...advice(account));
    }
    if (e?.appleMessage) parts.push(h("p", { className: "says" }, h("b", {}, `Apple says: ${e.appleMessage}`)));
    if (e?.maybeApplied) parts.push(h("p", {}, "The change may or may not have been made. Press Check to see before you try again."));
    if (e?.status) parts.push(h("pre", {}, `HTTP ${e.status}${e.excerpt ? `\n${e.excerpt}` : ""}`));
    return parts;
  }

  // One action at a time; the inputs stay fixed while it runs.
  async function act(work) {
    if (busy) return;
    busy = true;
    const controls = () => [teamBox, ownerBox, branchBox, bundleBox, audienceBox, checkButton, closeButton, ...buttons];
    controls().forEach((c) => (c.disabled = true));
    log.replaceChildren(h("p", {}, "Working… keep this page open."));
    const waiting = log.firstChild;
    try {
      await work();
    } catch (e) {
      const account = accountMismatch(state);
      forget();
      say("bad", ...explain(e, account));
      flow.note(`Stopped: ${e?.message ?? e}${e?.status ? ` HTTP ${e.status}` : ""}`);
      showReport();
    }
    waiting.remove();
    if (!details.hidden) showReport();
    busy = false;
    controls().forEach((c) => (c.disabled = false));
    refreshGroupChoice();
  }

  let buttons = [];
  let refreshGroupChoice = () => {};
  const button = (id, label, work) => {
    const b = h("button", { id, onclick: () => act(work) }, label);
    buttons.push(b);
    return b;
  };

  async function readTeams() {
    const found = await flow.loadTeams();
    teams = found.teams;
    teamBox.replaceChildren(...teams.map((t) => h("option", { value: t.id }, `${t.name} (${t.appleId})`)));
    teamBox.value = found.activeId ?? teams[0].id;
    teamLabel.hidden = teams.length < 2;
    fillFromTeam();
  }

  function readInput() {
    const name = cleanOwner(ownerBox.value);
    const branch = cleanBranch(branchBox.value);
    const bundleId = cleanBundleId(bundleBox.value);
    if (!name) throw new StopError("Enter your GitHub user name.");
    if (!branch) throw new StopError("Enter a valid branch name.");
    if (!bundleId) throw new StopError("Enter a valid bundle id.");
    ownerBox.value = name;
    branchBox.value = branch;
    save("owner", name);
    save("branch", branch);
    const team = teams.find((t) => t.id === teamBox.value);
    return { teamId: team.id, owner: name, branch, bundleId, savedBundleId: savedBundleId(team), audience: ownAudience ? audienceBox.value : null, savedAudience: savedAudience(team), groupId: null, manual };
  }

  async function runCheck() {
    if (!teams.length) await readTeams();
    result.replaceChildren();
    state = null;
    const input = readInput();
    state = await flow.check(input);
    // Kept only once Apple has confirmed it, so that a typing mistake is not remembered.
    if (state.app) {
      const { appleId } = teams.find((t) => t.id === input.teamId);
      save(`bundle.${appleId}`, input.bundleId);
      save(`testers.${appleId}`, state.audience);
      audienceBox.value = state.audience;
    }
    show();
    showReport();
  }

  const numbered = (list) => h("ol", {}, ...list.map((t) => h("li", {}, t)));
  const items = (list) => h("ul", {}, ...list.map((t) => h("li", {}, t)));
  const willDo = (steps) =>
    h("div", {}, h("p", {}, "The button below will, in this order:"), numbered(steps.map((s) => stepText(s, state))));

  function show() {
    const a = assess(state);
    const shown = state;
    buttons = [];
    refreshGroupChoice = () => {};
    const out = [h("h2", {}, "What was found"), items(a.facts)];
    if (a.github.length) out.push(h("h2", {}, "GitHub and Apple"), h("div", { id: "github" }, items(a.github)));
    if (a.account) out.push(h("div", { id: "account", className: a.account.ownerKind === "user" ? "box bad" : "box" }, ...advice(a.account)));
    if (a.notes.length) out.push(items(a.notes));
    for (const b of a.blockers) out.push(h("div", { className: "box bad" }, b));
    out.push(h("h2", {}, "What would be built"), h("div", { className: "box", id: "plan" }, a.build));

    if (a.askManual) {
      const start = field("manual-branch", { value: manual?.startBranch ?? "dev" });
      const upstream = h("input", { id: "manual-upstream", type: "checkbox", checked: manual?.fromUpstream ?? false });
      out.push(
        h("label", {}, "Branch of your fork that has the folder ci_scripts", start),
        h("label", {}, upstream, ` “${state.branch}” is not in my fork: take it from ${CONFIG.upstreamOwner}/${CONFIG.repo}`),
        button("manual", "Use this and check again", async () => {
          const startBranch = cleanBranch(start.value);
          if (!startBranch) throw new StopError("Enter a valid branch name.");
          manual = { startBranch, fromUpstream: upstream.checked };
          await runCheck();
        }));
    }

    if (a.connect) {
      const place = h("div", {});
      out.push(
        h("h2", {}, a.connect === "needed" ? "Next: connect GitHub" : "If Apple refuses your fork: connect GitHub again"),
        h("p", {}, `Sign in to GitHub as an admin of ${state.fork} and check which account GitHub shows. Give Apple's Xcode Cloud app access to that repository, authorize it when GitHub asks, and go on until Apple says it is connected. This page is not told when you are done: come back to this tab and press Check.`),
        button("connect", "Connect GitHub", async () => {
          const page = await flow.connectPage(shown);
          if (page.address) {
            place.replaceChildren(h("a", { id: "connect-link", className: "link", href: page.address, target: "_blank", rel: "noopener" }, "Open the connection page in a new tab"));
          } else if (page.state === "setup_complete") {
            place.replaceChildren(h("div", { className: "box" },
              h("p", {}, `Apple considers ${shown.fork} connected, so there is no page to open.`),
              ...(a.account ? advice(a.account) : [h("p", {}, "Press Check and go on from there.")])));
          } else {
            place.replaceChildren(h("div", { className: "box" },
              h("p", {}, `Apple gives no page to open. It calls the state of this connection “${page.state ?? "not given"}”.`), ...advice(a.account)));
          }
        }),
        place);
    }

    if (a.setup) {
      out.push(h("h2", {}, "Next: set up"), willDo(a.setup));
      let picker = null;
      if (a.askGroup) {
        picker = h("select", { id: "group", onchange: () => refreshGroupChoice() },
          h("option", { value: "" }, "Choose…"), ...state.groupChoice.groups.map((g) => h("option", { value: g.id }, g.name)));
        out.push(h("label", {}, "TestFlight group that gets the builds (you must be in it)", picker));
      }
      const b = button("setup", "Set up Xcode Cloud", async () => {
        const groupId = picker?.value || null;
        const told = { ...shown, groupChoice: chooseGroups(shown.groupChoice.groups, groupId) };
        await flow.setUp(told, groupId, (t) => say("good", `Done: ${t}`));
        await runCheck();
      });
      if (picker) refreshGroupChoice = () => { b.disabled = busy || !picker.value; };
      out.push(b);
    }

    if (a.start) {
      const more = a.start.length > 1;
      out.push(
        h("h2", {}, "Next: build"), willDo(a.start),
        button("start", `${more ? "Save these settings and start" : "Start"} a build of “${state.plan.codeBranch}”`, async () => {
          await flow.startBuild(shown, (t) => say("good", `Done: ${t}`));
          const text = planText(shown);
          forget();
          say("good",
            h("p", {}, "Apple accepted the build request. ", text),
            h("p", {}, "Watch it in App Store Connect: Apps, your app, then the Xcode Cloud tab. When it has finished, it appears in TestFlight. This tool cannot see how the build is going."));
        }));
    }
    result.replaceChildren(...out);
    refreshGroupChoice();
  }

  act(readTeams);
  return { host, close };
}
