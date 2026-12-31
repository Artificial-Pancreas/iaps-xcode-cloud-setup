import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_WORDS } from "../src/apple.js";
import { createJournal, maskAnswer, maskJson, maskPath, maskText } from "../src/report.js";
import { APPLE_ID, BUNDLE, TEAM } from "./fake.mjs";

const OWNER = "a-rather-long-user-name-1984";
const known = { ids: [TEAM, APPLE_ID], names: ["Jo Sample"], keep: [OWNER, "main"] };
const TOKEN = "gho_16C7e42F292c6912E7710c838347Ae178B4a";

test("paths: ids are masked to their last four characters, our own words stay", () => {
  const mask = (p) => maskPath(p, PATH_WORDS, known);
  assert.equal(mask(`/ci/api/teams/${TEAM}/products/${TEAM}/workflows-v15?limit=100&include_deleted=false`), "/ci/api/teams/…0001/products/…0001/workflows-v15?limit=100&include_deleted=false");
  assert.equal(mask(`/ci/api/teams/${TEAM}/scm-providers/42/connection-v2`), "/ci/api/teams/…0001/scm-providers/<id>/connection-v2");
  assert.equal(mask(`/ci/api/teams/${TEAM}/apps/find?bundle_id=${BUNDLE}`), "/ci/api/teams/…0001/apps/find?bundle_id=…eAPS");
  assert.equal(mask("/iris/v1/builds?filter[app]=1234567890&sort=-uploadedDate"), "/iris/v1/builds?filter[app]=…7890&sort=-uploadedDate");
  assert.match(mask(`/ci/api/teams/${TEAM}/setup-flow/scm-providers?git_clone_url=${encodeURIComponent(`https://github.com/${OWNER}/iAPS.git`)}`), new RegExp(`git_clone_url=https://github.com/${OWNER}/iAPS.git$`));
});

test("text: private values go, public GitHub names stay", () => {
  const mask = (t) => maskText(t, known);
  assert.equal(mask(`https://github.com/${OWNER}/iAPS.git`), `https://github.com/${OWNER}/iAPS.git`);
  assert.equal(mask("write to jo.sample@example.invalid now"), "write to <email> now");
  assert.equal(mask(`https://github.com/login?state=abc&client_id=xyz#frag=1`), "https://github.com/login?state=<masked>&client_id=<masked>#<masked>");
  assert.equal(mask(`https://user:${TOKEN}@github.com/x/y`), "https://<masked>@github.com/x/y");
  assert.equal(mask(`t ${TOKEN}`), "t <masked>");
  assert.equal(mask(`team ${APPLE_ID} of Jo Sample, other ZYXWV98765`), "team …2345 of <team name>, other …8765");
  assert.equal(mask("installation 123456789"), "installation …6789");
  for (const plain of ["connection_issue", "provider_paused", "success", "a_long_but_plain_state_name", "main"]) assert.equal(mask(plain), plain);
});

test("answers: handle, ids, secrets and names by key", () => {
  const masked = maskJson({
    repo_handle: { installation: 5, secret_part: TOKEN }, provider: "github", username: OWNER, is_user_connected: false, error: null,
    id: 987654321, access_token: "short", first_name: "Jo", list: [{ owner_id: "abcdefghijkl" }], [TEAM]: 1, web_url: "https://github.com/a?x=1"
  }, known);
  assert.deepEqual(masked, {
    repo_handle: "<object with installation, secret_part>", provider: "github", username: OWNER, is_user_connected: false, error: null,
    id: "…4321", access_token: "<masked>", first_name: "<masked>", list: [{ owner_id: "…ijkl" }], "…0001": 1, web_url: "https://github.com/a?x=<masked>"
  });
  assert.equal(maskJson({ repo_handle: TOKEN }, known).repo_handle, "<string>");
  assert.equal(maskAnswer(`<html>${TOKEN}</html>`, known), `(not JSON, ${TOKEN.length + 13} characters)`);
  assert.equal(maskAnswer("", known), "(empty)");
});

test("a team named like the fork's owner does not hide the owner", () => {
  assert.equal(maskText("github.com/sample/iAPS", { ids: [], names: ["Sample"], keep: ["sample"] }), "github.com/sample/iAPS");
});

test("journal: bodies only for GitHub-related calls and failed writes", () => {
  const j = createJournal(PATH_WORDS);
  j.know({ ids: [TEAM] });
  const call = (method, tail, status, raw, failed = false) => j.call({ method, path: `/ci/api/teams/${TEAM}/${tail}`, status, raw, failed, write: method === "PUT" });
  call("GET", "products-v5?limit=100", 500, '{"message":"one"}', true);
  call("PUT", "targets/x/distribution-setup", 200, '{"message":"two"}');
  call("PUT", "targets/x/distribution-setup", 400, '{"message":"three"}', true);
  call("POST", "onboarding-preflight-v2", 200, '{"issues":[]}');
  call("PUT", "targets/x/distribution-setup", null, null, true);
  const text = j.text({ version: "1", date: "d", browser: "b" });
  assert.doesNotMatch(text, /one|two/);
  assert.match(text, /three/);
  assert.match(text, /\{"issues":\[\]\}/);
  assert.match(text, /no answer$/);
  assert.equal(text.includes(TEAM), false);
});
