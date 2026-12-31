# Xcode Cloud setup from a signed-in browser page: the calls

Facts only. Nothing here is documented by Apple unless stated, and Apple can change any of it. No request was made to Apple while writing this; everything comes from reading public sources (collected 2026-12-31).

## How to read the certainty marks

| Mark | Meaning |
|---|---|
| **[2]** | Seen in two or more sources |
| **[1]** | Seen in one source |
| **[inf]** | Inferred, or general knowledge. Test it before relying on it |

Sources, by letter:

| Letter | Source | Weight |
|---|---|---|
| **X** | Shell script posted in the pull request discussion, built from recorded Xcode traffic | Closest to Apple. Its author said that creating the product was confirmed with a throwaway app, but that linking the app and creating the workflow were not confirmed at the time of posting |
| **L** | The existing setup tool (no licence, read for facts only) | Derived from X, then extended. Its author reports it working for a real app |
| **S** | The tool's test stand-in for Apple's site | Same author as L, so not an independent witness of Apple's behaviour |
| **B** | A second bookmark page, linked from the pull request discussion | Derived from X, with different choices for GitHub connection |
| **C** | A separate MIT-licensed App Store Connect command-line tool, with its tests | Independent. X took the variable format and the build-number call from it |
| **F** | Community notes on the Shortcuts file format | Independent of the above |
| **H** | `shortcuts help sign` and `man shortcuts` on macOS 26.6.2 | Apple's own text |

A [2] made of only X, L and B means one recording and later tools that rely on it. S is never counted.

---

## Overview

### Host and API families

All calls go to `https://appstoreconnect.apple.com`, same origin as the signed-in page.

| Family | Base path | Style | Used for |
|---|---|---|---|
| CI API | `/ci/api` | plain JSON, `snake_case` keys, version suffix in the path (`-v2`, `-v5`, `-v15`) | teams, app lookup, Xcode Cloud products, workflows, GitHub connection, build start, next build number |
| iris | `/iris/v1` | JSON:API (`data`, `attributes`, `relationships`, `included`), `camelCase` keys | apps, uploaded builds, TestFlight groups and testers, users |
| Session | `/olympus/v1/session` | plain JSON, `camelCase` | which provider is active, the signed-in email |
| Page setup | `/users/current/setup` | JSON, shape not known | contains the signed-in email |

Almost every CI path starts with `/ci/api/teams/{teamId}`. Below, `{T}` stands for `/ci/api/teams/{teamId}`.

### Authentication and headers

- The browser's own session cookies are enough. Send requests with same-origin credentials. **[2]** (L, B)
- Headers sent on both families: `Accept: application/json`, `Content-Type: application/json`, `X-Requested-With: XMLHttpRequest`. **[2]** (X, L, B, C). On iris GETs `Content-Type` can be left out. **[2]** (L, B)
- No CSRF token or other special header is used by any source on this host. **[2]**
- Outside a browser, X and C also send `Origin: https://appstoreconnect.apple.com` and `Referer: https://appstoreconnect.apple.com/`. Inside a page the browser handles these. **[2]**
- The main sign-in cookie is named `myacinfo`. **[1]** (X). A page script does not need to touch it.
- `Content-Type` stays the same on `PUT`/`POST` with no body. **[1]** (L)

### `window.fetch` on Apple's pages

L states that App Store Connect replaces `window.fetch`, and that the replacement fails or hangs on some of these requests. Its remedy is to use the untouched `fetch` of an empty, same-origin, hidden iframe. **[1]** B uses the page's own `fetch` on desktop browsers. The sources disagree on whether this matters; the iframe is the safer choice.

L gives each request a time limit of 30 seconds (15 for the lookups of builds and GitHub). These are the tool's choices, not Apple's limits.

### Errors

| Status | Meaning | Mark |
|---|---|---|
| 401 | Signed out or session expired. Sign in and start again | [2] (L, B, C) |
| 403 | The role does not allow it, or the session is no longer good | [1] (C) |
| 404 on `apps/find` | No such app. Normal answer, not a fault | [2] (X, L, B) |
| 404 on one workflow | No workflow with that id. Normal answer | [1] (L) |
| 5xx | Fault at Apple. A write may or may not have been applied, so read again before repeating it | [1] (C) |

- CI errors: the body shape is not established. The sources show the raw text (cut to 300–400 characters) with the status. S uses an object with `message`.
- iris errors: `{ "errors": [ { "status", "code", "title", "detail", "source": { "pointer" }, "meta": { "associatedErrors": { "<key>": [ {same shape} ] } } } ] }`. The useful text can sit in `meta.associatedErrors`. **[1]** (L)
- A successful CI `PUT` can have an empty body. Do not parse it blindly. **[2]** (L, B)
- If a session has ended, a write can be answered by a redirect to another page, and so by something that is not JSON. **[1]** (C)

### Order of calls for a full setup

1. `GET /ci/api/teams-v2`
2. `GET {T}/apps/find`
3. `GET /iris/v1/apps`, then `GET /iris/v1/builds` (highest build number)
4. `GET {T}/products-v5` (already set up?), then the product's workflows if there is one
5. `POST {T}/setup-flow/scm-repositories`; if the fork is not visible, `GET {T}/setup-flow/scm-providers`, the user connects, repeat the `POST`
6. `POST {T}/onboarding-preflight-v2`
7. *Everything above creates nothing. From here on, things are created.* `POST {T}/onboard-target`
8. `GET {T}/products/{productId}/repos-v2` and `GET {T}/configuration-options-v9`
9. `PUT {T}/products/{productId}/workflows-v15/{workflowId}` with a **build** action
10. `PUT {T}/targets/{productId}/distribution-setup` (links the app)
11. `PUT {T}/products/{productId}/next-build-number`
12. `PUT` the same workflow again, now with an **archive** action
13. Read the workflow, add the TestFlight group as a post-action, `PUT` it back
14. When the user asks: `PUT {T}/products/{productId}/builds/{buildId}`

---

## 1. Find the user's teams

`GET /ci/api/teams-v2` **[2]** (X, L, B)

Response: a top-level **array**, no wrapper.

| Field | Meaning | Mark |
|---|---|---|
| `id` | The team id used in every `{T}` path | [2] |
| `name` | Team name. Handle it being absent | [1] (L) |
| `wwdr_team_id` | The 10-character Apple Developer Team ID, as used in bundle ids | [2] |
| `public_provider_id` | Matches `provider.publicProviderId` of the session call | [1] (B) |
| `links.scm_setup_link` | General page for connecting a source-control account. See section 4 | [2] (X, B) |

- L ignores entries without `wwdr_team_id`; they cannot be used for this.
- `id` and `wwdr_team_id` are different values. Always take the path id from `id`. C uses the session's `publicProviderId` as the path id, so `id` and `public_provider_id` are probably equal. **[inf]**

Which team the website is showing now: `GET /olympus/v1/session` **[2]** (B, C)

- `provider.publicProviderId` **[2]**; `provider.providerId`, `provider.name`, `availableProviders[]` (same three fields), `user.emailAddress` **[1]** (C)
- This matters because iris calls answer for the provider the website is showing (**[1]**, B), while CI calls name the team in the path. If the user picks a team other than the active one, the iris calls look in the wrong place. **[inf]** Compare the two and ask the user to switch team on the website if they differ.

## 2. Find the app and its highest build number

### App, CI side

`GET {T}/apps/find?bundle_id={bundleId}` **[2]** (X, L, B)

- 404: the team has no such app.
- 200: one object with `name`, `bundle_id`, `primary_locale`, `sku`. These four are sent back in section 5, step 4. `name`, `primary_locale`, `sku` **[2]**; `bundle_id` in the answer **[2]** (X, B).
- URL-encode the bundle id.

### App, iris side

`GET /iris/v1/apps?filter[bundleId]={bundleId}&limit=50` **[2]** (L, B)

- `data[]`: `id` (the numeric App Store app id, a string), `attributes.bundleId`.
- Both sources then pick the entry whose `attributes.bundleId` is **exactly** the wanted one. Do not take the first entry without checking.
- This `id` is what builds and TestFlight groups are filtered by. The CI product id is a different thing.

### Builds

`GET /iris/v1/builds?filter[app]={appId}&sort=-uploadedDate&limit=200` **[2]** (L, B)

- `data[].attributes.version` is the build number, as a **string**.
- It may contain dots (`"12.1"`). Both sources take the integer part and the maximum over all entries, and treat an entry that does not start with a number as a failed lookup.
- An empty list means 0.
- Sorted by date, so the newest is not always the highest. Take the maximum, not the first. Only the newest 200 are seen.
- If the lookup fails, both sources ask the user for the number.
- Failed uploads also use up a number, according to the pull request discussion. This list may not contain them. **[inf]**

## 3. Is Xcode Cloud already set up?

### Products

`GET {T}/products-v5?limit=100` **[2]** (X, L, B). C uses `products-v4` with the same `limit`.

`{ "items": [ … ] }`, each item:

| Field | Meaning | Mark |
|---|---|---|
| `id` | Product id (UUID) | [2] |
| `name` | The `project_name`/`target_name` given at creation, or the app's name | [2] |
| `bundle_id` | Present when linked to an app | [2] |
| `app_id` | Empty or absent while the product is not linked to an app | [2] (X, L, B) |
| `type`, `icon_url` | | [1] (C) |

No paging is known for this call.

### Workflows of a product

- List: `GET {T}/products/{productId}/workflows-v15?limit=100&include_deleted=false` → `{ "items": [ { "id", "content": { "name", "description", … } } ] }` **[1]** (C)
- One: `GET {T}/products/{productId}/workflows-v15/{workflowId}` → `{ "id", "content": { …the workflow object… } }` **[2]** (L, C). S also shows a `metadata` object beside `content`.

### States to report

| Finding | State |
|---|---|
| No item with the bundle id | Not set up |
| Item with the expected `name`, no `app_id` | An earlier setup stopped before the app was linked. Reuse this product id, do not create a second one. X, L and B all do this |
| Item with the bundle id, workflow has a `build` action and no `archive` action | An earlier setup stopped before the last step. Continue from there without linking again (L) |
| Item with the bundle id, workflow has an `archive` action | Set up |
| Item with the bundle id, but none of our workflows | Set up in another way, e.g. from Xcode. L changes nothing in that case |

L only looks for one workflow id that it can compute (see "Ids", below). The list call gives a full picture and is the better base for a report. **[inf]**

## 4. Connect the fork on GitHub

### Ask whether Xcode Cloud can see the repository

`POST {T}/setup-flow/scm-repositories` **[2]** (X, L, B)

```json
{ "repositories": [ { "git_clone_url": "https://github.com/OWNER/REPO.git", "desired_permissions": "admin" } ] }
```

Response: an array, one entry per repository asked for.

| Field | Meaning | Mark |
|---|---|---|
| `repo_handle` | Present only if Xcode Cloud can use the repository. Opaque: keep the JSON value as it is (it may be an object) and send it back unchanged in section 5 | [2] |
| `provider` | Source-control provider value, can be passed to the next call | [1] (B) |
| `error` | Reason the repository cannot be used | [1] (B) |

Not connected can look like: an empty array, an entry without `repo_handle`, or an HTTP error. X and B treat any error of this call as "not connected"; L does so only for 404 and stops on others.

### Get the link for the user

`GET {T}/setup-flow/scm-providers?…` **[2]** (L, B)

| Query parameter | Value | Mark |
|---|---|---|
| `git_clone_url` | Same URL as above | [2] |
| `redirectAfterSuccessUri` (camelCase, unlike the others) | Where Apple sends the user at the end | [2], but the values differ |
| `desired_permissions` | `admin` | [1] (L) |
| `provider` | The value from the previous answer, if there was one | [1] (B) |

Values used for `redirectAfterSuccessUri`: L uses `https://appstoreconnect.apple.com/apps`; B uses the team's `links.scm_setup_link` with `/success` added, which is what Apple's own page does according to B.

Response:

| Field | Meaning | Mark |
|---|---|---|
| `web_url` | The page to send the user to | [2] |
| `info_url` | Fallback if there is no `web_url` | [1] (B) |
| `state` | State name. Its values are not listed anywhere | [2] |

If there is no URL, Apple offers no way to connect this repository. The usual cause is a wrong repository name.

**Do not use `links.scm_setup_link` as the user's link.** X did; L reports that it fails with Apple's message "Missing Session Token". **[1]**

### What the user does

Open the link in a **new tab** (the form must stay open), sign in to GitHub, install or allow Apple's Xcode Cloud GitHub App, and give it access to the one repository. Then return to the first tab. **[2]** (L's guide, B)

### How the tool learns that it is done

There is no callback. After the user returns and presses a button, repeat the `scm-repositories` call and look for `repo_handle`. **[2]** No source polls or mentions a delay. Allow a second try. **[inf]**

B notes that a browser closes a `prompt()` box when another tab opens, so use an element on the page.

### Final check

`POST {T}/onboarding-preflight-v2` with `{ "git_remote_url": "https://github.com/OWNER/REPO.git" }` **[2]** (X, L, B)

Response: `{ "issues": [ … ] }`. Empty means the setup can go ahead. Anything else means Apple refuses; the shape of an issue is not known, so show it as JSON.

Note the different names: `git_clone_url` in one call, `git_remote_url` in the other, same value.

### Related reads, not needed for the setup

**[1]** (C):

- `GET {T}/scm-providers-v2`: array with `id`, `provider` (e.g. `github`), `provider_display_name`, `is_registered`, `is_user_connected`, `is_on_premise`, `supports_registration_flow`, `register_type`, `install_type`, `connect_type`, `host`, `username`, `oauth_callback_base_uri`, `webhook_uri`
- `GET {T}/scm-providers/{providerId}/connection-v2`: `status` (seen: `success`, `connection_issue`, `provider_paused`), `error`

## 5. Create the product and the workflow

### Step 1: product

`POST {T}/onboard-target` **[2]** (X, L, B; confirmed with a throwaway app by X's author)

| Field | Value used | Note |
|---|---|---|
| `repo_handle` | From section 4, unchanged | |
| `project_name` | The app's name | This becomes the product's `name` while it is not linked, which is how an unfinished setup is found again |
| `target_name` | Same as `project_name` in all sources | |
| `target_type` | `"app"` | No other value seen |
| `deployment_target` | iOS version as a string, e.g. `"17.6"` | Use our app's minimum version |
| `device_families` | `["iPhone"]` | No other value seen |
| `product_creation_entry_point` | `"report_navigator"` | Names the place in Xcode the setup was started from |

Response: `onboard_result.target_id`. **This is the product id.** The same value is used under `/targets/{…}` and `/products/{…}`. **[2]**

Calling this twice would make a second product. Store the id at once, and look for an unlinked product first (section 3).

### Step 2: values for the workflow

- `GET {T}/products/{productId}/repos-v2` → `primary_repos[0].repo.id`: the repository id for the workflow **[2]** (X, L, B)
- `GET {T}/configuration-options-v9` → `default_xcode_version`, `default_macos_version` **[2]**; `default_timezone` (an object with at least `id`, needed only for schedules) **[1]**

C uses `configuration-options-v10` for the same thing; it only shows `default_timezone` from it.

### Step 3: first version of the workflow, build only

`PUT {T}/products/{productId}/workflows-v15/{workflowId}`

The client chooses `{workflowId}`, and the same call creates and updates. The body is the workflow object itself, **not** wrapped in `content`. **[2]** (X, L, B; C for updates)

This version has one action of type `build`. See "The workflow object".

### Step 4: link the app

`PUT {T}/targets/{productId}/distribution-setup` **[2]** (X, L, B)

```json
{ "app_name": "…", "bundle_id": "…", "primary_locale": "…", "sku": "…" }
```

Values come from `apps/find`: `name` → `app_name`, the rest under the same names. Skip this step if the product already has the bundle id.

### Step 5: next build number

See section 7. L does it **before** the archive version of the workflow exists, so nothing can be uploaded with a low number. X and B do it last. Either works on paper.

### Step 6: final version, archive

`PUT` to the same workflow URL, same body except for the action, which is now `archive`. The sources keep the same action `id`. **[2]**

### Step 7: TestFlight group

Read the workflow, add the post-action described below, `PUT` it back. See section 8 for the group id.

L also writes a complete workflow with archive and post-actions in one `PUT`, but only as a second workflow for a product that is already linked. **[1]** So the post-action can probably be sent in step 6 already. **[inf]**

### Why two versions

Xcode does it in this order: build-only workflow, link app, archive workflow. X's author says that the order may matter. Nobody reports trying another one. Keep it.

### Ids

- `{workflowId}`, `{buildId}`, action, post-action and variable ids are UUIDs made by the client, lower case. **[2]**
- X, L and B derive the workflow id from the product id by changing its last hexadecimal digit, so that a second run hits the same workflow instead of making another. This is a convention of those tools and Apple does not need it. An alternative is to find our workflow by `content.name` in the list. **[inf]**

## 6. Change the variables of a workflow

1. `GET {T}/products/{productId}/workflows-v15/{workflowId}` and take `content`
2. Change `content.environment_variables` only
3. `PUT` the same URL with the whole changed `content` as the body (without the `content` wrapper) **[2]** (L, C)

Rules:

- The `PUT` replaces the whole workflow. Send back every field that came in, including ones we do not know. **[2]**
- There is no version number or lock in the request. The last write wins, so read immediately before writing. **[inf]**
- Keep the `id` of a variable whose value changes. Give a new variable a new UUID. **[2]** (C for the first, L and C for the second)
- Entries that hold a secret come back with a redacted value. Send them back **unchanged** and Apple keeps the secret. **[1]** (C)

A variable:

```json
{ "id": "<uuid>", "name": "BRANCH", "value": { "plaintext": "dev" } }
```

`value` has exactly one key: **[1]** (C), `plaintext` **[2]**

| Key | Use |
|---|---|
| `plaintext` | Normal variable, readable |
| `ciphertext` | Write a new secret. Needs encryption with a key from `GET /ci/auth/keys/client-encryption` (outside `/ci/api`). Not needed for a branch name |
| `redacted_value` | Read only: a secret exists. May be `"***"` or an empty string |

S uses the key `redacted` for the same thing. C is the independent source, so trust `redacted_value`; copying unknown entries as they are avoids the question.

Product-wide ("shared") variables are separate: `{T}/products/{productId}/product-environment-variables[/{id}]`, with `name`, `value`, `is_locked`, `workflow_ids`; workflows refer to them by id in `product_environment_variables`. **[1]** (C)

A locked workflow can be changed and started only by Admins and App Managers. **[1]** (L)

## 7. Next build number

Read: `GET {T}/products/{productId}/next-build-number` → `next_build_number` (integer), sometimes `testflight_url` **[2]** (L, C); `testflight_url` **[1]** (C)

Write: `PUT {T}/products/{productId}/next-build-number?next_build_number={n}` with no body. The value is in the **query**. **[2]** (X, L, B, C)

- Xcode Cloud counts from 1 by itself and does not know about builds uploaded from elsewhere. TestFlight refuses a number that is not higher than the highest one for the same app version. So set it to highest + 1. **[2]**
- Must be greater than 1. Skip the call when the answer would be 1. Apple refuses with a message such as "The build number must be greater than 1." **[1]** (L; the wording comes from S)
- Must be higher than the current value. **[1]** (C) Read first and only ever raise it.
- Needs the Admin or App Manager role. **[1]** (C)
- C reads the value again after writing to confirm it.
- Do this again before an Xcode Cloud build if GitHub builds were uploaded in between.

## 8. Internal TestFlight group

### Find

`GET /iris/v1/betaGroups?filter[app]={appId}&limit=50` **[1]** (L)

`data[]`: `id`, `attributes.name`, `attributes.isInternalGroup`, `attributes.hasAccessToAllBuilds`. Keep those with `isInternalGroup` true.

`GET /iris/v1/betaGroups/{groupId}/betaTesters?limit=1` **[1]** (L): an empty `data` means nobody is in the group.

### Create

`POST /iris/v1/betaGroups` **[1]** (L)

```json
{ "data": { "type": "betaGroups",
  "attributes": { "name": "iAPS", "isInternalGroup": true, "hasAccessToAllBuilds": true },
  "relationships": { "app": { "data": { "type": "apps", "id": "<appId>" } } } } }
```

Response: `data.id`.

### Add the user

1. `GET /iris/v1/users?limit=200` → `data[].attributes`: `email`, `username`, `firstName`, `lastName`. The address can be in `email` or in `username`; take the one with an `@`. **[1]** (L)
2. If there is more than one person, find the signed-in one. L looks for each address in the text of `GET /users/current/setup`. `GET /olympus/v1/session` → `user.emailAddress` (C) looks simpler. **[inf]** Compare without regard to case.
3. `POST /iris/v1/betaTesters` **[1]** (L)

```json
{ "data": { "type": "betaTesters",
  "attributes": { "email": "…", "firstName": "…", "lastName": "…" },
  "relationships": { "betaGroups": { "data": [ { "type": "betaGroups", "id": "<groupId>" } ] } } } }
```

L treats any failure as "tell the user how to do it by hand": app → TestFlight → `+` beside Internal Testing.

### Builds do not reach the group by themselves

`hasAccessToAllBuilds` (automatic distribution) does **not** cover builds from Xcode Cloud. The workflow needs a post-action that names the group. **[1]** (L, whose guide says that setups without it built successfully but nothing arrived in TestFlight). The pull request discussion agrees that the post-action is needed.

Which group to use, as L decides it: every internal group with `hasAccessToAllBuilds`; otherwise the only internal group; with several and none marked, ask the user.

## 9. Start a build and read its state

### Start

`PUT {T}/products/{productId}/builds/{buildId}` with a new UUID as `{buildId}` **[1]** (L)

```json
{ "workflowID": "<workflowId>", "branchName": "dev", "clean": true }
```

- These keys are camelCase with a capital `ID`, unlike the rest of the CI API.
- Nothing is known about the answer. S gives an empty one.
- The body has no variables in any source. To pass a different value, change the workflow first (section 6), then start the build.
- `branchName` is a branch **of the connected fork**. The workflow's manual start condition must allow it.

### Read the state

**No source reads builds from a signed-in page.** L sends the user to the Xcode Cloud section of the website instead. What is known:

- Apple's **public** API has `GET /v1/ciProducts/{id}/buildRuns` and `GET /v1/ciWorkflows/{id}/buildRuns`, on another host and with an API key token instead of cookies. **[2]** (C, web search results) Both take `limit` (up to 200) and `sort=-number` for newest first **[1]** (C)
- `data[].attributes` there: `number`, `createdDate`, `startedDate`, `finishedDate`, `executionProgress` (`PENDING`, `RUNNING`, `COMPLETE`), `completionStatus` (`SUCCEEDED`, `FAILED`, `ERRORED`, `CANCELED`, `SKIPPED`; only once complete), `startReason`, `cancelReason`, `issueCounts`, `sourceCommit`. **[1]** (C)
- Two things to try on a real account, read-only: `GET /iris/v1/ciProducts/{productId}/buildRuns?limit=10` (iris resembles the public API elsewhere), and `GET {T}/products/{productId}/builds…` with some version suffix. **[inf]** Best: open the Xcode Cloud page of an app that has builds and look at the browser's network list.
- Fallback that is known to work: section 2's `GET /iris/v1/builds` shows a build once it has been uploaded.

---

## The workflow object

This is the body of the `PUT` and the value of `content` in a `GET`. Values are those for one manual-only TestFlight workflow.

```json
{
  "name": "TestFlight",
  "description": "",
  "disabled": false,
  "locked": false,
  "clean": true,
  "repo": "<primary_repos[0].repo.id>",
  "container_file_path": "FreeAPS.xcworkspace",
  "xcode_version": "<default_xcode_version, unchanged>",
  "macos_version": "<default_macos_version, unchanged>",
  "start_conditions": {
    "manual": { "branch": { "branch": { "kind": "branch", "is_all_match": true, "patterns": [] } } }
  },
  "actions": [
    {
      "id": "<uuid A>",
      "action_type": "archive",
      "default_name": "Archive - iOS",
      "scheme": "<scheme>",
      "platform": { "name": "iOS" },
      "is_required": true,
      "archive_config": { "distribution_type": "testFlightInternalOnly" }
    }
  ],
  "post_actions": [
    {
      "id": "<uuid B>",
      "name": "TestFlight Internal Testing - iOS",
      "type": "testFlight_internal",
      "deployment_config": {
        "archive_action_id": "<uuid A>",
        "testflight_deployment_ids": { "beta_group_ids": ["<groupId>"], "beta_tester_ids": [] }
      }
    }
  ],
  "product_environment_variables": [],
  "environment_variables": [
    { "id": "<uuid C>", "name": "BRANCH", "value": { "plaintext": "dev" } }
  ]
}
```

### Top level

| Field | Value | Alternatives and notes | Mark |
|---|---|---|---|
| `name` | Text shown on the website | | [2] |
| `description` | `""` | C sends an empty string, not `null`, to clear it | [2] |
| `disabled` | `false` | `true` switches the workflow off | [2] |
| `locked` | `false` | `true` limits changes and starts to Admins and App Managers. Required for external TestFlight | [2], effect [1] |
| `clean` | `true` | Clean build | [2] |
| `repo` | Repository id, a **string**, in the sources that write it | C's test data shows an object `{ "id": … }`. X, L and B, which really write it, use the string | [2] |
| `container_file_path` | Path of the workspace or project in the repository, e.g. `Name.xcworkspace` | `Name.xcodeproj` also seen | [2] |
| `xcode_version` | Copied from the configuration options | C's test data has the string `"latest:all"`, and `"latest:stable"` in an example. May also be an object. Copy whatever type arrives | [2] |
| `macos_version` | Copied from the configuration options | C's test data: `"15"` | [2] |
| `start_conditions` | Object, see below | C's test data also has an array in places; writers use the object | [2] |
| `actions` | Array, one entry here | | [2] |
| `post_actions` | Array | `[]` in X and B, and in L's first two writes | [2] |
| `product_environment_variables` | `[]` | Array of ids of shared variables | [2] |
| `environment_variables` | Array, see section 6 | | [2] |

### `start_conditions`

- `manual` alone means that nothing starts by itself. **[1]** (L). The nesting `manual.branch.branch` is correct: `branch` appears twice. **[2]**
- `is_all_match: true` with empty `patterns` allows every branch. **[2]**
- To allow one branch only: `is_all_match: false`, `patterns: [ { "pattern": "dev", "is_prefix": false } ]`. **[2]** (X, L, B)
- Other keys beside `manual`: `branch` (start on push; contains `source` with the same `kind`/`is_all_match`/`patterns`, and `auto_cancel_older_webhook_builds`) **[2]**; `scheduled_branch` **[1]**. Leave both out.

### `actions[]`

| Field | Archive version | Build version (step 3) | Mark |
|---|---|---|---|
| `id` | UUID | Same UUID | [2] |
| `action_type` | `archive` | `build` | [2]; C also has `analyze`; a test type surely exists [inf] |
| `default_name` | `Archive - iOS` | `Build - iOS` | [2] |
| `scheme` | Scheme name | Same | [2] |
| `platform` | `{ "name": "iOS" }` | Same | [2] |
| `is_required` | `true` | `true` | [2] |
| `archive_config.distribution_type` | `testFlightInternalOnly` | `none` | [2] |
| `destination_config` | Absent | `{ "destination_type": "any_iOS_device" }` | [2] |

Other value of `distribution_type`: `testFlightExternalAndAppStore`. **[1]** (L)

The scheme must be shared, i.e. stored in the repository. **[inf]** C lists a call that shows what Apple finds: `GET {T}/products/{productId}/schemes?container_file_path={path}&limit={n}` → `items[].name`. **[1]** It may be empty right after creation.

### `post_actions[]`

| Field | Value | Mark |
|---|---|---|
| `id` | UUID | [1] (L) |
| `name` | `TestFlight Internal Testing - iOS` | [1] (L); C has the matching external name |
| `type` | `testFlight_internal` | [1] (L). Others: `testFlight_external` [2] (L, C). Mixed case with an underscore |
| `deployment_config.archive_action_id` | The `id` of the archive action in the same workflow | [1] (L) |
| `deployment_config.testflight_deployment_ids.beta_group_ids` | iris ids of the groups | [1] (L) |
| `deployment_config.testflight_deployment_ids.beta_tester_ids` | `[]` | [1] (L) |

If the archive action gets a new `id`, `archive_action_id` must change with it.

---

## The iOS Shortcut

### File

A property list (binary or XML when made by a script), extension `.shortcut`. iOS 15 and later import only signed files. **[2]** (L, F)

Top-level keys:

| Key | Value | Mark |
|---|---|---|
| `WFWorkflowActions` | Array of actions | [2] |
| `WFWorkflowTypes` | `["ActionExtension"]`: shows it in the share sheet | [2] |
| `WFWorkflowInputContentItemClasses` | `["WFSafariWebPageContentItem"]`: accepts Safari pages only | [2] |
| `WFWorkflowOutputContentItemClasses` | `[]` | [1] (L) |
| `WFWorkflowImportQuestions` | Array of questions, see below | [2] |
| `WFWorkflowHasShortcutInputVariables` | `true`, because an action uses the shortcut's input | [1] (L) |
| `WFWorkflowNoInputBehavior` | What happens without a page. To show a message: `{ "Name": "WFWorkflowNoInputBehaviorShowError", "Parameters": { "Error": "<our text>" } }` | [1] (L) |
| `WFWorkflowMinimumClientVersion` | `900` (integer) | [2], value [1] |
| `WFWorkflowMinimumClientVersionString` | `"900"` | [2], value [1] |
| `WFWorkflowClientVersion` | `"2600.0"` in L; F describes a number such as 700 | [2], value [1] |
| `WFWorkflowIcon` | `WFWorkflowIconStartColor` (integer, RGBA; blue is 463140863), `WFWorkflowIconGlyphNumber` (integer, e.g. 59511) | [2] |
| `WFWorkflowName` | Optional. Without it the file name becomes the shortcut's name | [1] (F) |

A minimum version above the installed one makes the shortcut unusable on that phone. **[1]** (F)

### An action

```json
{ "WFWorkflowActionIdentifier": "is.workflow.actions.NAME",
  "WFWorkflowActionParameters": { "UUID": "<UPPER-CASE UUID>", "…": "…" } }
```

The `UUID` parameter lets later actions refer to this one's output. **[1]** (L)

### References to earlier results

- One value: `{ "OutputUUID": "<UUID of the action>", "OutputName": "<name>", "Type": "ActionOutput" }`
- The shortcut's own input (the Safari page): `{ "Type": "ExtensionInput" }` **[2]**
- As a whole parameter: `{ "Value": <reference>, "WFSerializationType": "WFTextTokenAttachment" }`
- Inside text: `{ "Value": { "string": "…", "attachmentsByRange": { "{POS, 1}": <reference> } }, "WFSerializationType": "WFTextTokenString" }` **[2]**. Each reference is marked in `string` by the character U+FFFC; `POS` counts UTF-16 units from the start.

### Question at import time

One entry of `WFWorkflowImportQuestions`: **[2]** (L, F)

| Key | Value |
|---|---|
| `ActionIndex` | Position of the target action in `WFWorkflowActions`, from 0 |
| `Category` | `"Parameter"` |
| `ParameterKey` | The parameter that receives the answer, e.g. `WFTextActionText` |
| `DefaultValue` | `""` |
| `Text` | The question |

The usual target is a Text action (`is.workflow.actions.gettext`, parameter `WFTextActionText`) near the start. The answer is stored in the shortcut, so it is asked once. The user can leave it empty, so handle that. Adding an action before the target shifts its index.

### Run JavaScript on the page

Identifier `is.workflow.actions.runjavascriptonwebpage` **[1]** (L)

| Parameter | Value |
|---|---|
| `WFJavaScript` | The script, as text or as text with references |
| `WFInput` | The shortcut's input: `{ "Value": { "Type": "ExtensionInput" }, "WFSerializationType": "WFTextTokenAttachment" }` |

- The script must call `completion(…)`. Shortcuts waits for it. **[1]** (L calls it without a value, straight after starting its form; elements and handlers added to the page stay alive after the shortcut ends.)
- A value given to `completion(value)` becomes the action's output, for later actions. **[inf]** (general knowledge; no source here uses it)
- Values are inserted into the script as raw text. Reduce them to safe characters first, or a value can break or change the script.
- The user must switch on **Settings → Apps → Shortcuts → Advanced → Allow Running Scripts**. iOS also asks once for permission per website. **[1]** (L's guide)
- Works from Safari's share sheet, not from the Shortcuts app.

### Other actions seen

**[1]** (L). All start with `is.workflow.actions.`

| Name | Parameters |
|---|---|
| `comment` | `WFCommentActionText` ([2], F) |
| `gettext` | `WFTextActionText` ([2], F) |
| `ask` | `WFAskActionPrompt`, `WFInputType` = `Text` |
| `list` | `WFItems` (array of strings) |
| `choosefromlist` | `WFInput` (attachment), `WFChooseFromListActionPrompt` |
| `text.match` | `text`, `WFMatchTextPattern` |
| `text.replace` | `WFInput`, `WFReplaceTextFind`, `WFReplaceTextReplace`, `WFReplaceTextRegularExpression` = true |
| `conditional` | `GroupingIdentifier` (shared UUID), `WFControlFlowMode` 0 = if, 1 = otherwise, 2 = end; on the first one `WFCondition` (100 = has any value) and `WFInput` = `{ "Type": "Variable", "Variable": <attachment> }` |
| `downloadurl` | `WFURL`, `WFHTTPMethod`, `ShowHeaders` = true, `WFHTTPHeaders` = `{ "Value": { "WFDictionaryFieldValueItems": [ { "WFItemType": 0, "WFKey": <text>, "WFValue": <text> } ] }, "WFSerializationType": "WFDictionaryFieldValue" }` |

What the existing shortcut does with them: takes the stored username (or asks), lets the user choose a branch, fetches one file from the fork on GitHub, and passes name, branch and result into the page script. iOS asks for permission to contact each site the first time.

### Signing

`shortcuts sign --mode anyone --input unsigned.shortcut --output signed.shortcut` on a Mac **[2]** (L, H)

| Mode | Effect (H) |
|---|---|
| `people-who-know-me` (**default**) | Signed locally. Only your own devices, or people who have your contact details, can import it |
| `anyone` | Notarised through iCloud. Anyone can import it. This is the one for a public download |

- `anyone` contacts Apple, so it needs a network connection. A signed-in iCloud account is probably needed too. **[inf]**
- The signed file differs on every run, even for the same input. **[1]** (L)
- A signed file is an Apple Encrypted Archive holding `Shortcut.wflow`. To check one: a little-endian 32-bit length at byte 8 gives the size of a property list starting at byte 12, whose `SigningCertificateChain[0]` is a DER certificate; its public key opens the file with `aea decrypt -sign-pub`; then `aa extract`. **[1]** (L). Its author found this check useful after one signed file came out with the wrong content.

Installing on iPhone: download in Safari, open the file from Downloads, answer the question, add. **[1]** (L's guide)

### Bookmark instead of a shortcut

- A bookmark whose address is `javascript:` followed by the script. Works in desktop browsers and on phones. **[2]** (L, B)
- The script must end in an expression without a value (`void 0`), or the browser replaces the page with the result. **[2]**
- Encode at least `%`, `#`, line breaks and tabs, and characters outside ASCII. Plain spaces may stay. **[1]** (L). Encoding everything also works but is longer (B).
- Browsers limit the length. L minifies and sets its own limit at 45,000 characters; no source gives a browser's real limit.
- Some browsers block it. B's fallback is to paste the script into the developer console.
- The bookmark has no import question, so the form must ask for the username.

---

## GitHub side

No sign-in, no token.

| Call | Checks | Mark |
|---|---|---|
| `GET https://api.github.com/repos/{owner}/{repo}/contents/{path}?ref={branch}` with `Accept: application/vnd.github.raw+json` | That the repository, branch and file exist. 200 returns the file's text | [1] (L) |
| `HEAD https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{path}` | Same | [1] (X) |

- Path used: `ci_scripts/ci_post_clone.sh`, the script Xcode Cloud runs after cloning. Without it these apps do not build.
- 404 means repository, branch or file is missing, **or the repository is private**. The answer does not tell which.
- Any other answer (e.g. 403 for the rate limit) means "unknown", not "missing". L continues in that case.
- URL-encode the branch in `ref`.
- From the page: send without credentials and without cache. The API allows calls from other origins. L contradicts itself here: its shortcut code says that Apple's page cannot make this call, yet its form makes it when used as a bookmark. Treat a failure as "unknown".

---

## Open questions

1. **Build status.** No known call from a signed-in page (section 9).
2. **Answer of the build start call**, and its failures: unknown branch, locked or disabled workflow, no compute hours left.
3. Does the build start call accept variables for one build only? No source shows it.
4. Can the post-action be part of the first archive `PUT`? Probably.
5. Is the order build → link → archive really required?
6. How long after connecting GitHub does `scm-repositories` show the repository? All values of `state`.
7. Shape of `issues` in the preflight and of CI errors.
8. Is `teams-v2[].id` always equal to `public_provider_id`?
9. Do iris calls follow the website's active team only? One source says so.
10. Which roles can create a product? Only the build number (Admin, App Manager) is stated. Is an agreement or a first-time acceptance of Xcode Cloud's terms needed? Nothing in the sources.
11. Does the user's fork need its submodules' repositories to be connected too? Public ones are fetched by the clone script in the existing projects, without extra access.
12. Real length limits of bookmarks.

## Where the sources disagree

| Subject | Versions |
|---|---|
| GitHub link | X: `links.scm_setup_link`. L: that link fails, use `scm-providers`. B: also `scm-providers` |
| `redirectAfterSuccessUri` | L: the site's `/apps` page. B: `scm_setup_link` + `/success` |
| Products call | X, L, B: `products-v5`. C: `products-v4` |
| Configuration options | X, L, B: `-v9`. C: `-v10` |
| Page's own `fetch` | L: unreliable. B: used without remark |
| When to set the build number | L: before the archive version. X, B: after |
| `repo` in the workflow | X, L, B: string id. C's test data: object |
| Redacted secret | C: `redacted_value`. S: `redacted` |
| Errors of `scm-repositories` | X, B: any error means not connected. L: only 404 |

The version suffixes differ because Apple raises them over time and keeps old ones for a while. **[inf]** Keep every path in one place in our code, and report a 404 on a versioned path as "Apple may have changed this".

## Out of scope, seen in passing

- **New app record:** `POST /iris/v1/apps` with the version, info and localisations in `included`; X says `distribution-setup` creates the app by itself, L says it fails if there is none.
- **Weekly schedule:** `start_conditions.scheduled_branch` with `source` and `schedule`; needs `default_timezone`.
- **Second workflow for another branch:** another client-made workflow id under the same product, with its own `start_conditions` and post-actions.
- **External testers:** post-action `testFlight_external`, `distribution_type` `testFlightExternalAndAppStore`, `locked` true.
- **Mac and Vision Pro:** two opt-in settings related to the app and two attributes of TestFlight groups can be switched off on iris; otherwise Apple may send harmless warning emails.
- **Identifiers on the developer site:** a different host and different rules; not read.

## Not fetched

- `identifiers.js`: left out as instructed. Apple's own documentation and forum pages: not opened, because no request was to go to Apple's sites.
- Everything else listed in the task was fetched.

---

## Implementation notes

Facts the tool needed that are not in the text above. They come from general knowledge of public documentation, not from other setup tools.

- **GitHub, does a branch exist:** `GET https://api.github.com/repos/{owner}/{repo}/branches/{branch}` (URL-encoded) → `name`. The `contents` call alone is not enough, because `ref` also accepts tags and commits, which cannot be started as a branch. GitHub redirects old names of renamed accounts, repositories and branches, so the returned `name` or `full_name` is compared with the one asked for. **[inf]**
- **GitHub, list of branches:** `GET …/branches?per_page=100&page={n}` → array with `name`. **[inf]**
- **GitHub, does the repository exist publicly:** `GET …/repos/{owner}/{repo}` → `full_name`. This tells "no such repository or private" apart from "no such branch or file". **[inf]**
- **GitHub, limit without sign-in:** 60 requests an hour for one internet address. A Check needs about 3 to 6, more if many branches have to be looked at. **[inf]**
- **Shortcut, output name of `text.replace`:** `Updated Text`. The reference works by `OutputUUID`; the name is only a label. **[inf]**

### Observed on a real account, 2026-12-31

One attempt, on an iPhone, with a public fork on a personal GitHub account whose owner is its admin. The user had installed Apple's GitHub App for that repository only.

- **A `repo_handle` and an empty preflight do not prove that Apple accepts the repository.** `scm-repositories` returned a `repo_handle` and `onboarding-preflight-v2` returned no issues, and `POST {T}/onboard-target` was then refused with HTTP 400. Nothing was created. The cause is not known yet.
- **Shape of a CI API error**, from that answer (OWNER replaced). The quotes inside `message` are U+201D on both sides:

```json
{
  "message": "You must have ”Admin” permission to the repository ”https://github.com/OWNER/iAPS.git”.",
  "details": [],
  "actions": [],
  "recovery_actions": [
    { "dismiss_label": "OK" },
    { "feedback_label": "Provide Feedback", "feedback_component": "Xcode Cloud | New Bugs" }
  ],
  "should_show_error": true
}
```

### Observed later the same day: the cause, and a setup that worked

Same account and phone, Safari, tool version 0.2.0. All ids and names below are invented.

- **Cause of the refusal above:** Apple had the user linked to GitHub as another GitHub account than the fork's owner. A password manager had signed them in to GitHub with a second account during an earlier authorisation. It was cancelled midway, and the identity was linked all the same.
- **What solved it:** on GitHub, signed in as that other account, Settings → Applications → Authorized GitHub Apps → Xcode Cloud → Revoke. Then sign in to GitHub as the fork's owner, connect again and authorise. After that the whole write sequence of the setup went through, and a build start was accepted and started a build. The answers of that run were not recorded.
- **`GET {T}/scm-providers-v2`** answers as described under "Related reads": an array, here with one entry holding `id`, `provider`, `provider_display_name`, `is_on_premise`, `is_registered`, `is_user_connected`, `supports_registration_flow`, `register_type` (`"auto"`), `install_type` (`"web"`), `connect_type` (`"web"`), `host`, `username`, `oauth_callback_base_uri`. **`username` is the linked GitHub account.** While Apple refused, `is_user_connected` was `true` and `username` was the other account.
- **None of the other answers showed the problem.** In that state `connection-v2` gave `{"status":"success"}`, `onboarding-preflight-v2` gave `{"issues":[]}`, and `scm-repositories` gave a `repo_handle`.
- **`POST {T}/setup-flow/scm-repositories`**, connected:

```json
[ {
  "host_and_port": "github.com",
  "git_clone_url": "https://github.com/OWNER/iAPS.git",
  "desired_permissions": "admin",
  "repo_name": "iAPS",
  "authentication_not_required": false,
  "owner_name": "OWNER",
  "provider": "github",
  "repo_handle": { "provider": "github", "repo_id": "555000111", "host": "github.com" }
} ]
```

  After Apple's GitHub App was uninstalled: HTTP 200 with the same entry, without `repo_handle` and without `error`.
- **`GET {T}/setup-flow/scm-providers?…`**, values of `state` seen so far:

| `state` | Rest of the answer |
|---|---|
| `setup_complete` | No `web_url`. `scm_provider` (shaped like an entry of `scm-providers-v2`) and `repository` with `handle` (`provider`, `repo_id`, `host`), `owner_name`, `repo_name`, `owner_avatar_url`. Given also while the wrong account was linked |
| `needs_install` | `web_url`, pointing at `/ci/api/teams/{teamId}/internal-setup-flow/scm-providers?…` on Apple's host, and `scm_provider` |

  The state after the user's authorisation was revoked was not recorded.
- **From the shortcut on Apple's page**, calls to `api.github.com` worked, and so did writing to the clipboard.

One more GitHub call the tool uses, from general knowledge: `GET https://api.github.com/users/{name}` → `type`, `User` or `Organization`. **[inf]**

### Observed with version 0.3.1, 2026-12-31

- A workflow with `distribution_type` `testFlightInternalOnly` and the post-action `testFlight_internal` as described above delivered its build to the internal group. App Store Connect shows the build as "Testing" with the label "Internal". Such a build cannot be added to external groups.
