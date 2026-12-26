import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync, readdirSync, appendFileSync} from "node:fs";

const repo = "m1ngshum/switchback";
const owner = 140998506;
const assets = ".build/release/";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

async function github(path, method = "GET", data) {
  const upload = Buffer.isBuffer(data);
  const host = upload ? "uploads.github.com" : "api.github.com";
  const response = await fetch(`https://${host}/repos/${repo}/${path}`, {
    method, redirect: "error",
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      "Content-Type": upload ? "application/octet-stream" : "application/json",
    },
    body: upload ? data : JSON.stringify(data),
  });
  assert.equal(response.status, method === "POST" ? 201 : 200, path);
  return response.json();
}

function one(items) {
  assert.ok(Array.isArray(items));
  assert.equal(items.length, 1, "Expected exactly one match");
  return items[0];
}

export function target(env, version) {
  assert.equal(env.GITHUB_REPOSITORY, repo);
  assert.equal(env.GITHUB_REPOSITORY_ID, "1443948319");
  assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
  const sha = env.GITHUB_SHA;
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.match(version, /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/);
  assert.ok(version.split(".").every(n => +n <= 65535) && version !== "0.0.0");
  const tag = "v" + version;
  const manual = env.GITHUB_EVENT_NAME === "workflow_dispatch";
  if (manual) {
    assert.equal(env.GITHUB_REF, "refs/heads/main");
    assert.equal(env.REQUESTED_TAG, tag);
    assert.equal(env.REQUESTED_SHA, sha);
  } else {
    assert.equal(env.GITHUB_EVENT_NAME, "push");
    assert.equal(env.GITHUB_REF, "refs/tags/" + tag);
    assert.equal(env.NEW_TAG_PUSH, "true");
  }
  return {sha, tag, create: manual && env.CREATE_TAG === "true", run: env.GITHUB_RUN_ID};
}

async function checkTag(api, {sha, tag, create}) {
  // A successful empty list is evidence of absence. A failed lookup never is.
  const refs = await api("git/matching-refs/tags/" + tag);
  assert.ok(Array.isArray(refs));
  for (const ref of refs) assert.ok(ref.ref.startsWith("refs/tags/" + tag));
  const matches = refs.filter(ref => ref.ref === "refs/tags/" + tag);
  if (create) {
    assert.equal(matches.length, 0, "Tag already exists");
    return "new";
  }
  const object = one(matches).object;
  assert.match(object.sha, /^[a-f0-9]{40}$/);
  assert.ok(["commit", "tag"].includes(object.type));
  const commit = object.type === "tag" ? (await api("git/tags/" + object.sha)).object : object;
  assert.equal(commit.type, "commit");
  assert.equal(commit.sha, sha);
  return object.sha;
}

async function checkCI(api, sha) {
  const runs = await api("actions/workflows/verify.yml/runs?branch=main&event=push&head_sha=" + sha);
  assert.equal(runs.total_count, 1);
  const run = one(runs.workflow_runs);
  assert.equal(run.head_repository.id, 1443948319);
  assert.equal(run.path, ".github/workflows/verify.yml");
  assert.equal(run.event, "push");
  assert.equal(run.head_branch, "main");
  assert.equal(run.head_sha, sha);
  assert.equal(run.status, "completed");
  assert.equal(run.conclusion, "success");
  const jobs = await api(`actions/runs/${run.id}/jobs`);
  assert.equal(jobs.total_count, jobs.jobs.length);
  for (const name of ["security", "macos"]) {
    const job = one(jobs.jobs.filter(j => j.name === name));
    assert.equal(job.head_sha, sha);
    assert.equal(job.status, "completed");
    assert.equal(job.conclusion, "success");
  }
}

function verifyDraft(release, id, {tag, sha}) {
  assert.equal(release.id, id);
  assert.equal(release.tag_name, tag);
  assert.equal(release.draft, true);
  assert.equal(release.prerelease, false);
  assert.equal(release.target_commitish, sha);
}

export async function guard(api, candidate, approved = false, draftId = null) {
  const {sha, tag, run} = candidate;
  const gate = await api("environments/release");
  assert.equal(gate.name, "release");
  assert.ok(Number.isSafeInteger(gate.id));
  const rule = one(gate.protection_rules.filter(r => r.type === "required_reviewers"));
  const reviewer = one(rule.reviewers);
  assert.equal(reviewer.type, "User");
  assert.equal(reviewer.reviewer.id, owner);
  if (approved) {
    const review = one(await api(`actions/runs/${run}/approvals`));
    assert.equal(review.state, "approved");
    assert.equal(review.user.id, owner);
    assert.equal(one(review.environments).id, gate.id);
  }
  await checkCI(api, sha);
  let found = false;
  for (let page = 1; ; page++) {
    const releases = await api("releases?per_page=100&page=" + page);
    assert.ok(Array.isArray(releases));
    for (const release of releases) {
      assert.equal(typeof release.tag_name, "string");
      if (release.tag_name === tag || release.id === draftId) {
        assert.ok(draftId !== null && !found, "Unexpected or duplicate release");
        verifyDraft(release, draftId, candidate);
        found = true;
      }
    }
    if (releases.length < 100) break;
  }
  if (draftId !== null) assert.ok(found, "Missing release draft");
  const main = await api("git/ref/heads/main");
  assert.equal(main.object.type, "commit");
  assert.equal(main.object.sha, sha);
  const ref = await checkTag(api, candidate);
  return `${gate.id}:${ref}`;
}

export function filesFor(tag) {
  const zip = `switchback-${tag.slice(1)}-extension.zip`;
  const names = [zip, "build.cdx.json", "SHA256SUMS"];
  assert.deepEqual(readdirSync(assets).sort(), names.toSorted());
  const files = new Map(names.map(name => [name, readFileSync(assets + name)]));
  const bom = JSON.parse(files.get("build.cdx.json"));
  assert.equal(bom.bomFormat, "CycloneDX");
  assert.equal(bom.metadata.component.version, tag.slice(1));
  assert.ok(bom.components.length > 0);
  const sums = files.get("SHA256SUMS");
  assert.equal(sums.toString(), `${digest(files.get(zip))}  ./${zip}\n${digest(files.get("build.cdx.json"))}  build.cdx.json\n`);
  return {files, checksum: digest(sums)};
}

function verifyAssets(release, files) {
  assert.equal(release.assets.length, files.size);
  for (const [name, bytes] of files) {
    const asset = one(release.assets.filter(a => a.name === name));
    assert.equal(asset.state, "uploaded");
    assert.equal(asset.digest, "sha256:" + digest(bytes));
  }
}

export async function publish(api, candidate, files, binding, download) {
  const {sha, tag, create} = candidate;
  assert.equal(await guard(api, candidate, true), binding);
  if (create) {
    await api("git/refs", "POST", {ref: "refs/tags/" + tag, sha});
    binding = binding.replace(/:new$/, ":" + sha);
  }
  const existing = {...candidate, create: false};
  const ref = binding.split(":")[1];
  assert.equal(await checkTag(api, existing), ref);
  const draft = await api("releases", "POST", {
    tag_name: tag, name: tag, target_commitish: sha, draft: true,
    body: `Browser extension only. [Build the macOS helper from source](https://github.com/${repo}/tree/${sha}).`,
  });
  const draftId = draft.id;
  assert.ok(Number.isSafeInteger(draftId));
  verifyDraft(draft, draftId, candidate);
  const path = "releases/" + draftId;
  for (const [name, bytes] of files) {
    await api(path + "/assets?name=" + name, "POST", bytes);
  }
  assert.equal(await guard(api, existing, true, draftId), binding);
  const staged = await api(path);
  verifyDraft(staged, draftId, candidate);
  verifyAssets(staged, files);
  await api(path, "PATCH", {draft: false});
  const live = await api("releases/tags/" + tag);
  assert.equal(live.id, draftId);
  assert.equal(live.tag_name, tag);
  assert.equal(live.draft, false);
  assert.equal(live.prerelease, false);
  assert.equal(await checkTag(api, existing), ref);
  verifyAssets(live, files);
  for (const [name, bytes] of files) {
    const response = await download(`https://github.com/${repo}/releases/download/${tag}/${name}`);
    assert.equal(response.status, 200);
    assert.equal(digest(Buffer.from(await response.arrayBuffer())), digest(bytes));
  }
}

if (import.meta.main) {
  const env = process.env;
  const candidate = target(env, JSON.parse(readFileSync("extension/manifest.json")).version);
  const mode = process.argv[2];
  if (mode === "prepare") {
    const binding = await guard(github, candidate);
    const {checksum} = filesFor(candidate.tag);
    appendFileSync(env.GITHUB_OUTPUT, `binding=${binding}\nchecksum=${checksum}\n`);
    appendFileSync(env.GITHUB_STEP_SUMMARY, `Review ${candidate.tag} at ${candidate.sha}, tag ${binding}, SHA256SUMS digest ${checksum}\n`);
  } else {
    const {files, checksum} = filesFor(candidate.tag);
    assert.equal(checksum, env.CHECKSUM);
    if (mode === "approve") {
      assert.equal(await guard(github, candidate, true), env.BINDING);
    } else {
      assert.equal(mode, "publish");
      await publish(github, candidate, files, env.BINDING, fetch);
    }
  }
}
