# iAPS on Xcode Cloud: setup tool

Sets up Apple's Xcode Cloud for people who already build [iAPS](https://github.com/Artificial-Pancreas/iAPS) with GitHub Actions, from a web browser signed in to App Store Connect. No Mac needed. It comes as an iOS shortcut and as a browser bookmark; both run the same script and open the same form on the App Store Connect page.

> **Not yet tried on a real Apple account.** The Apple calls are undocumented. They are described, with how certain each fact is, in [apple-calls.md](apple-calls.md). The tests use a stand-in written from that file, so they show that the tool follows the file, not that the file is right.

## Files

| Path | Content |
|---|---|
| `src/config.js` | Names and fixed values of iAPS |
| `src/plan.js` | Decisions without network: branch plan, build number, recognising our workflow, variables, texts |
| `src/apple.js` | Apple calls. All paths are in one table. The client used by Check refuses to write |
| `src/github.js` | Public GitHub lookups |
| `src/flow.js` | Check, Connect, Set up, Start |
| `src/form.js`, `src/main.js` | The form, and starting it on the page |
| `src/guide.html` | Template of the guide page |
| `build.mjs` | Writes `docs/` |
| `docs/` | Generated and committed. Published by GitHub Pages |
| `test/` | Tests and the stand-in for Apple, GitHub and a web page |

## Build and test

Needs Node.js 22 or later. No packages to install.

```sh
node build.mjs          # writes docs/
node --test test/*.test.mjs
```

Run the build after every change in `src/`; a test fails if `docs/` is out of date.

The shortcut must be signed, which works only on a Mac with a network connection (`shortcuts sign --mode anyone`, which goes through Apple). The build opens the signed file and compares the script in it with the source. Signing gives a different file each time, so an unchanged shortcut is not signed again; `node build.mjs --resign` forces it. If signing fails, the build says so and ends with an error, the unsigned file stays in `build/` (ignored by git), and the guide page says that the shortcut is not available.

## Publish

In the GitHub repository: Settings → Pages → Deploy from a branch → `main`, folder `/docs`. People who installed the shortcut or bookmark keep the version they have; they must add it again to get a new one.

## What it changes, and when

- **Check** and **Connect GitHub** change nothing at Apple. Two of the questions are sent as `POST` (`scm-repositories`, `onboarding-preflight-v2`), because that is how Apple's site asks them.
- **Set up Xcode Cloud** creates the Xcode Cloud product if missing, creates or finishes the workflow `iAPS TestFlight`, and raises the next build number.
- **Start a build** saves the branch choice in that workflow if it differs, raises the next build number if TestFlight has caught up, and starts the build.
- Each step reads again what it depends on. If something differs from what Check showed, or an answer has an unexpected form, it stops. No write is repeated by itself, and there is no call that deletes anything.
- Requests go only to `appstoreconnect.apple.com` and `api.github.com`. `localStorage` on Apple's site keeps the GitHub user name and the branch, nothing else.

The workflow is recognised by its name, description, workspace, scheme, single action, distribution type and manual start. If someone changes one of these on Apple's site, the tool refuses to touch it. Changing `workflowName` or `workflowDescription` in `src/config.js` makes the tool not recognise workflows made earlier.

## Not verified against Apple

Everything about Apple comes from other people's work, most of it from one recording. In particular:

| Subject | What the tool assumes |
|---|---|
| Linking the app and creating the workflow | As in the notes. The source that recorded them had not confirmed them itself |
| Minimum iOS version sent when creating the product | `17.6` (`deploymentTarget` in `src/config.js`), the iAPS app target's value on `dev`. Whether Apple uses it for anything is unknown |
| Order build-only workflow, link, archive workflow | Kept as Xcode does it |
| A complete workflow in one `PUT` for an app that is already linked | One source |
| The TestFlight post-action | One source |
| Returned workflow | Apple gives back name, description, start conditions and actions as they were sent. If not, the tool stops with "looks different" |
| `scm-repositories` answers | 400, 404, 409 and 422 mean "not connected"; other errors stop the tool |
| `redirectAfterSuccessUri` | `https://appstoreconnect.apple.com/apps`. Another source uses a different address |
| `teams-v2[].public_provider_id` | Equals the session's `publicProviderId`. If the field is missing, `id` is used instead |
| Which repository a product uses | Only its id is known. The tool looks for a GitHub address in the answer; without one it shows a note |
| Answer of the build start | Not known. Any 2xx answer that is empty or JSON counts as accepted |
| Page's own `fetch` | The sources disagree. The tool uses the one of an empty hidden frame |
| GitHub calls from Apple's page | The sources disagree. If blocked, the form asks the user which branch has the script |
| Delays | After creating the product or linking the app, Apple may need time. The tool stops, and Check and Set up continue from there |
| More than 200 uploads | Only the newest 200 are seen when looking for the highest number |
| Shortcut | The file is signed and its content verified, but it was not installed on a phone |
| Bookmark length | About 50,000 characters. Not tried in any browser |
| Look of the form and the guide page | Not looked at in a browser |

There is no known way to read the progress of a build, so the tool only says where to look.

## First trial on a real account

Use an account whose owner accepts the risk, and on a computer first: open the developer tools, Network tab, "Preserve log", before running the bookmark. Remove cookies, team ids, names and emails before sharing anything.

**Check**
- [ ] The form opens, looks right on a phone and a computer, and its styles do not leak into the page.
- [ ] Requests to `/ci/api`, `/iris/v1` and `/olympus/v1` answer 200 with JSON. None is a `PUT`; the only `POST`s are `scm-repositories` and `onboarding-preflight-v2`.
- [ ] Requests to `api.github.com` are not blocked by the page. Test with the bookmark and with the shortcut.
- [ ] App name and highest build number are right.
- [ ] `teams-v2`: compare `id` and `public_provider_id`. With several teams, switch team on the website and check again.

**Connect GitHub**
- [ ] Before connecting: note the status and body of `scm-repositories`.
- [ ] The page in the new tab works and ends without "Missing Session Token".
- [ ] After returning, Check sees the connection. Note how long it takes.

**Set up**
- [ ] The minimum iOS version matches the iAPS project.
- [ ] Order of writes: `onboard-target`, workflow, `distribution-setup`, `next-build-number`, workflow, workflow. Note status and body of each.
- [ ] `GET` of the workflow: compare with what was sent. Note fields Apple adds or changes.
- [ ] `repos-v2`: note whether the repository's address is in it, and under which key.
- [ ] App Store Connect shows one product and one workflow, manual start only, TestFlight internal only, with the right group. Other workflows are unchanged.
- [ ] Check now says "ready". Set up is no longer offered.

**Start**
- [ ] The request for the start: status and body. The build appears in the Xcode Cloud tab, on the branch the form named.
- [ ] The build log shows the expected branch, repository and commit. Test all three cases: branch with the script, branch without it, branch only in the original repository.
- [ ] After changing from the second case to the first, both variables are gone from the workflow.
- [ ] The build number is above the last one, and the build reaches TestFlight and the group.
- [ ] It installs over the existing app and keeps the settings.

**Shortcut**
- [ ] It installs from the published page, asks for the user name, and appears in Safari's share sheet.
- [ ] The name is filled in the form. Also try an empty answer and a pasted GitHub address.
- [ ] The form keeps working after the shortcut has ended.

Afterwards remove the "New and untested" box from `src/guide.html`, update the table above, and build again.
