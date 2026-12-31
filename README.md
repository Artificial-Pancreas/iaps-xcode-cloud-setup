# iAPS on Xcode Cloud: setup tool

Sets up Apple's Xcode Cloud for people who already build [iAPS](https://github.com/Artificial-Pancreas/iAPS) with GitHub Actions, from a web browser signed in to App Store Connect. No Mac needed. It comes as an iOS shortcut and as a browser bookmark; both run the same script and open the same form on the App Store Connect page.

> **New.** Setup and the start of a build have worked on one real Apple account (see "Confirmed on a real account"). The Apple calls are undocumented. They are described, with how certain each fact is, in [apple-calls.md](apple-calls.md). The tests use a stand-in written from that file, so they show that the tool follows the file, not that Apple always answers that way.

## Files

| Path | Content |
|---|---|
| `src/config.js` | Names and fixed values of iAPS |
| `src/plan.js` | Decisions without network: branch plan, build number, recognising our workflow, variables, texts |
| `src/apple.js` | Apple calls. All paths are in one table. The client used by Check refuses to write |
| `src/report.js` | The text of "Copy details" and its masking |
| `src/github.js` | Public GitHub lookups |
| `src/flow.js` | Check, Connect, Set up, Start |
| `src/form.js`, `src/main.js` | The form, and starting it on the page |
| `src/guide.html` | Template of the guide page |
| `build.mjs` | Writes `docs/` |
| `minify.mjs` | Shortens the script for the bookmark |
| `docs/` | Generated and committed. Published by GitHub Pages |
| `test/` | Tests and the stand-in for Apple, GitHub and a web page |

## Build and test

Needs Node.js 22 or later. No packages to install.

```sh
node build.mjs          # writes docs/
node --test test/*.test.mjs
```

The bookmark holds a shortened script (no comments and spaces, short names for variables), because browsers limit the length of a bookmark. The shortcut holds the readable one. The tests run both.

Run the build after every change in `src/`, the guide included, and before the tests: the test "docs/ is up to date" compares the committed `docs/` with the source and fails until then. No other test reads `docs/`.

The shortcut must be signed, which works only on a Mac with a network connection (`shortcuts sign --mode anyone`, which goes through Apple). The build opens the signed file and compares the script in it with the source. Signing gives a different file each time, so an unchanged shortcut is not signed again; `node build.mjs --resign` forces it. If signing fails, the build says so and ends with an error, the unsigned file stays in `build/` (ignored by git), and the guide page says that the shortcut is not available.

The version shown in the form, the guide and the report is the number in `package.json` and a short hash of the script. Raise the number for a release; the hash changes by itself.

## Publish

In the GitHub repository: Settings → Pages → Deploy from a branch → `main`, folder `/docs`. People who installed the shortcut or bookmark keep the version they have; they must add it again to get a new one.

## What it changes, and when

- **Check** and **Connect GitHub** change nothing at Apple. Two of the questions are sent as `POST` (`scm-repositories`, `onboarding-preflight-v2`), because that is how Apple's site asks them.
- **Set up Xcode Cloud** creates the Xcode Cloud product if missing, creates or finishes the workflow `iAPS TestFlight`, and raises the next build number.
- **Start a build** saves the branch choice in that workflow if it differs, raises the next build number if TestFlight has caught up, and starts the build.
- Each step reads again what it depends on. If something differs from what Check showed, or an answer has an unexpected form, it stops. No write is repeated by itself, and there is no call that deletes anything.
- Requests go only to `appstoreconnect.apple.com` and `api.github.com`. `localStorage` on Apple's site keeps the GitHub user name, the branch, and for each team the bundle id of the app and the choice of testers (the keys hold the team id), nothing else.

## Copy details

After Check, and after any error, the form shows a text for the user to send to us. The tool sends it nowhere. It contains:

- the tool version, date and browser user agent;
- the steps run, their results and error messages;
- each Apple call since the form was opened: method, path and HTTP status;
- the answers to the GitHub-related calls (`scm-repositories`, `scm-providers…`, `connection-v2`, preflight), to the creation of the product, and to any other write that failed.

GitHub user, repository and branch names stay readable. Masked are team ids and other long ids (last four characters stay), team names, emails, query values in addresses, and anything that looks like a token. Of `repo_handle` only the type and key names are given. Answers that are not JSON are given as a length. Cookies and headers are never recorded. Masking works by patterns (`src/report.js`), and Apple's answers are not fully known, so the user is asked to look through the text first.

The workflow is recognised by its name, description, workspace, scheme, single action, distribution type and manual start. If someone changes one of these on Apple's site, the tool refuses to touch it. Changing `workflowName` or `workflowDescription` in `src/config.js` makes the tool not recognise workflows made earlier.

## The GitHub account Apple has

Apple links an Apple account to one GitHub account, and refuses the setup if that account is not an admin of the fork. Nothing but the `username` in `scm-providers-v2` shows this beforehand. When it differs from the fork's owner, the tool asks GitHub what the owner is:

- a person: Set up is not offered, because a personal fork has no other admin;
- an organization, or GitHub does not say: a warning, and Set up stays available.

In all cases the form shows how to link the right account. A setup that is already finished can still start builds.

## Workflow variables

The build script in iAPS reads three variables. The tool manages them in its workflow and leaves all others alone:

| Variable | Set when | Otherwise |
|---|---|---|
| `IAPS_BRANCH` | The branch is built through another one | Removed |
| `IAPS_REPOSITORY` | That branch comes from the original repository | Removed |
| `APP_IDENTIFIER` | The bundle id in the form is not `ru.artpancreas.<team id>.FreeAPS` | Removed |

`APP_IDENTIFIER` is written when the workflow is created. All three are compared and corrected by Start a build, and read back before the build is started.

**Fault up to version 0.3.0:** the bundle id in the form was used to find and connect the app, but not passed to the build. For an app with another bundle id the build compiled with the default, the archive worked, and every export failed with "Automatic signing cannot update bundle identifier" and "No profiles for … were found". Since 0.3.1 the variable carries it. A workflow made by an older version is corrected by the next Start a build in the form; a build started on Apple's page before that still uses the default.

## Internal and external testers

The form's choice decides `archive_config.distribution_type` of the archive action:

| Choice | Value | Lock |
|---|---|---|
| Internal testers only (default) | `testFlightInternalOnly` | Left as it is |
| Internal and external testers | `testFlightExternalAndAppStore` | `locked` is set to `true` |

Both kinds are recognised as our workflow. Until the user picks something, the form follows the existing workflow, then the choice of last time, then the default. A difference is a listed step of Set up or Start, read back afterwards, and a build is not started if the workflow does not hold what was shown. The post-action stays the internal group. Adding a build to an external group, and Apple's review, are up to the user.

## Confirmed on a real account

On 2026-12-31, with one account: iPhone, Safari, the shortcut, versions 0.2.0 and 0.3.1, a public fork on a personal GitHub account.

- The shortcut installs, opens the form, and Check runs to the end.
- GitHub lookups from Apple's page work, and so does copying the details.
- Apple refuses the product with "You must have Admin permission to the repository" when another GitHub account is linked, although `repo_handle`, preflight and connection status look fine. Revoking that account and connecting the right one solves it.
- The whole order of writes in Set up is accepted.
- Start a build is accepted, and the build starts.
- The iAPS build script runs on Xcode Cloud, and the whole workspace archives there, in about 8 minutes. The export of the first build failed because of the fault described above.
- With 0.3.1 and `APP_IDENTIFIER` saved by the tool, the build succeeded and was delivered to the internal TestFlight group. App Store Connect shows it as "Testing" with the label "Internal", Apple's mark for builds of the internal-only kind.

The answers of the successful run were not recorded, so details about them stay in the list below.

## Not verified against Apple

Everything else about Apple comes from other people's work, most of it from one recording. One successful run does not show how Apple behaves for other accounts. In particular:

| Subject | What the tool assumes |
|---|---|
| The build in the end | That it installs over the existing app |
| Builds for external testers | The value `testFlightExternalAndAppStore` comes from one source. That `locked` must be `true` is stated in the notes; whether it is needed without the external post-action is not known, nor whether this kind goes together with the internal post-action. Never tried |
| Building through another branch | `IAPS_BRANCH` and `IAPS_REPOSITORY`. The confirmed build started directly from its branch |
| Fork of an organization | That Apple accepts a linked account that is an admin of the fork but not its owner |
| Connect GitHub states | Only `setup_complete` and `needs_install` are known. The state after revoking is not |
| Pages of Connect GitHub | Their names and order in the guide are partly general knowledge of GitHub |
| Minimum iOS version sent when creating the product | `17.6` (`deploymentTarget` in `src/config.js`), the iAPS app target's value on `dev`. Whether Apple uses it for anything is unknown |
| Order build-only workflow, link, archive workflow | Accepted. Whether another order works is not known |
| A complete workflow in one `PUT` for an app that is already linked | One source. Used only when Xcode Cloud exists but our workflow does not |
| Returned workflow | Apple gives back name, description, start conditions and actions as they were sent. If not, the tool stops with "looks different" |
| `scm-repositories` answers | 400, 404, 409 and 422 mean "not connected"; other errors stop the tool |
| `redirectAfterSuccessUri` | `https://appstoreconnect.apple.com/apps`. Another source uses a different address |
| `teams-v2[].public_provider_id` | Equals the session's `publicProviderId`. If the field is missing, `id` is used instead |
| Which repository a product uses | Only its id is known. The tool looks for a GitHub address in the answer; without one it shows a note |
| Answer of the build start | Not recorded. Any 2xx answer that is empty or JSON counts as accepted |
| Page's own `fetch` | The sources disagree. The tool uses the one of an empty hidden frame, which works on an iPhone |
| GitHub calls from Apple's page | Confirmed only for the shortcut in Safari. If blocked, the form asks the user which branch has the script |
| Delays | After creating the product or linking the app, Apple may need time. The tool stops, and Check and Set up continue from there |
| More than 200 uploads | Only the newest 200 are seen when looking for the highest number |
| Bookmark | Not tried in any browser. Its length is about 61,600 characters; Firefox is believed to refuse bookmarks above 65,536 |

There is no known way to read the progress of a build, so the tool only says where to look.

## Trial checklist

Ticked items were seen on 2026-12-31 under the conditions above. For the rest use an account whose owner accepts the risk. On a computer open the developer tools, Network tab, "Preserve log", before running the bookmark. Remove cookies, team ids, names and emails before sharing anything.

**Check**
- [ ] The form opens, looks right on a phone and a computer, and its styles do not leak into the page.
- [ ] Requests to `/ci/api`, `/iris/v1` and `/olympus/v1` answer 200 with JSON. None is a `PUT`; the only `POST`s are `scm-repositories` and `onboarding-preflight-v2`.
- [x] Requests to `api.github.com` are not blocked by the page, with the shortcut.
- [ ] The same with the bookmark.
- [ ] App name and highest build number are right.
- [ ] `teams-v2`: compare `id` and `public_provider_id`. With several teams, switch team on the website and check again.

**Connect GitHub**
- [ ] Copy details after connecting, and after any refusal.
- [ ] Press Connect GitHub after revoking the authorisation, and note the `state`.
- [x] With another account linked on a personal fork, `username` shows it, and connecting the right account solves the refusal.
- [ ] Version 0.3.0 or later: in that case the form shows the steps and does not offer Set up.
- [ ] A fork of an organization, with an admin's account linked.
- [ ] Note every page GitHub and Apple show, and whether there is an "Authorize" page. Correct the guide if needed.
- [ ] The page in the new tab works and ends without "Missing Session Token".
- [ ] After returning, Check sees the connection. Note how long it takes.

**Set up**
- [x] All writes are accepted.
- [ ] Order of writes: `onboard-target`, workflow, `distribution-setup`, `next-build-number`, workflow, workflow. Note status and body of each.
- [ ] `GET` of the workflow: compare with what was sent. Note fields Apple adds or changes.
- [ ] `repos-v2`: note whether the repository's address is in it, and under which key.
- [ ] App Store Connect shows one product and one workflow, manual start only, TestFlight internal only, with the right group. Other workflows are unchanged.
- [ ] Check now says "ready". Set up is no longer offered.

**Start**
- [x] A build starts.
- [ ] The request for the start: status and body. The build is on the branch the form named.
- [ ] The build log shows the expected branch, repository and commit. Test all three cases: branch with the script, branch without it, branch only in the original repository.
- [ ] After changing from the second case to the first, both variables are gone from the workflow.
- [x] With a bundle id other than the default the export succeeds, and the build reaches TestFlight and the internal group.
- [ ] The build number is above the last one.
- [ ] For external testers: Apple accepts the changed workflow, the build has no "Internal" label, still reaches the internal group, and can be added to an external group. Then change back.
- [ ] It installs over the existing app and keeps the settings.

**Shortcut**
- [x] It installs from the published page and opens the form on an iPhone.
- [ ] The name is filled in the form. Also try an empty answer and a pasted GitHub address.
- [ ] The form keeps working after the shortcut has ended.

**Copy details**
- [x] The button copies on an iPhone.
- [ ] It copies on a computer.
- [ ] Nothing private is left in the text. Look at the answer of `scm-providers…` in particular.

**Bookmark**
- [ ] It can be saved and runs in Safari, Chrome, Firefox and Edge on a computer.

When the build is confirmed to install, change the "New" box in `src/guide.html`, update the table above, and build again.
