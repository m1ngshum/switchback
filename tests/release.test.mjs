import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import test from "node:test";
import {filesFor, guard, publish, target} from "../scripts/release.mjs";

const sha = "a".repeat(40);
const tag = "v1.2.3";
const env = {
  GITHUB_REPOSITORY: "m1ngshum/switchback", GITHUB_REPOSITORY_ID: "1443948319",
  GITHUB_RUN_ATTEMPT: "1", GITHUB_RUN_ID: "42", GITHUB_SHA: sha,
  GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main",
  REQUESTED_TAG: tag, REQUESTED_SHA: sha, CREATE_TAG: "true",
};
const manual = target(env, "1.2.3");
const pushed = target({...env, GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/tags/" + tag, NEW_TAG_PUSH: "true"}, "1.2.3");
const owner = {id: 140998506};
const commit = {type: "commit", sha};
const files = new Map([["test.zip", Buffer.from("test")]]);

function fixture(existing = false) {
  const run = {
    id: 7, head_repository: {id: 1443948319}, path: ".github/workflows/verify.yml",
    head_sha: sha, head_branch: "main", event: "push", status: "completed", conclusion: "success",
  };
  const jobs = ["macos", "security"].map(name => ({name, head_sha: sha, status: "completed", conclusion: "success"}));
  const rule = {type: "required_reviewers", reviewers: [{type: "User", reviewer: owner}]};
  const gate = {name: "release", id: 9, protection_rules: [rule]};
  const state = {
    gate, rule, run, jobs, main: commit, releases: [], writes: [],
    reviews: [{state: "approved", user: owner, environments: [{id: 9}]}],
    refs: existing ? [{ref: "refs/tags/" + tag, object: commit}] : [],
  };
  state.api = async (path, method, data) => {
    if (method) state.writes.push(method + " " + path);
    switch (path) {
      case "environments/release": return state.gate;
      case "actions/runs/42/approvals": return state.reviews;
      case "actions/workflows/verify.yml/runs?branch=main&event=push&head_sha=" + sha:
        return {total_count: 1, workflow_runs: [run]};
      case "actions/runs/7/jobs": return {total_count: 2, jobs};
      case "releases?per_page=100&page=1": return state.releases.slice(0, 100);
      case "releases?per_page=100&page=2": return state.releases.slice(100);
      case "git/ref/heads/main": return {object: state.main};
      case "git/matching-refs/tags/" + tag:
        if (state.draft?.draft) state.beforeFinalRead?.(state.draft);
        return state.refs;
      case "git/tags/" + "b".repeat(40): return {object: commit};
      case "git/refs":
        assert.deepEqual(data, {ref: "refs/tags/" + tag, sha});
        state.refs.push({ref: data.ref, object: commit});
        return;
      case "releases":
        state.draft = {...data, id: 8, assets: [], prerelease: false};
        state.releases.push(state.draft);
        return state.draft;
      case "releases/8/assets?name=test.zip":
        state.draft.assets.push({name: "test.zip", state: "uploaded", digest: "sha256:" + createHash("sha256").update(data).digest("hex")});
        state.afterUpload?.(state);
        return;
      case "releases/8":
        if (method) state.draft.draft = data.draft;
        return state.draft;
      case "releases/tags/" + tag: return {...state.draft, ...state.readback};
      default: throw Error(path);
    }
  };
  return state;
}

test("only exact main dispatch or newly pushed matching version tags", () => {
  for (const change of [
    {GITHUB_REF: "refs/heads/topic"}, {GITHUB_RUN_ATTEMPT: "2"}, {GITHUB_REPOSITORY_ID: "1"},
    {REQUESTED_SHA: "other"}, {REQUESTED_TAG: "v1.2.4"}, {GITHUB_EVENT_NAME: "push"},
  ]) assert.throws(() => target({...env, ...change}, "1.2.3"));
  for (const version of ["01.2.3", "0.0.0", "1.2.65536", "1.2.3-rc", "../bad"]) {
    assert.throws(() => target({...env, REQUESTED_TAG: "v" + version}, version));
  }
});

test("missing gate, stale evidence and ambiguous lookups stop before writes", async () => {
  for (const mutate of [
    s => s.gate = null, s => s.rule.reviewers.push({}), s => s.rule.reviewers = [],
    s => s.reviews = [], s => s.reviews[0].user = {id: 1}, s => s.reviews[0].state = "rejected",
    s => s.main = {sha: "other"}, s => s.run.event = "pull_request", s => s.run.head_sha = "other",
    s => s.run.conclusion = "failure", s => s.jobs[0].conclusion = "skipped", s => s.jobs.pop(),
    s => s.releases.push({tag_name: tag}), s => s.refs = {}, s => s.refs.push({ref: "refs/tags/" + tag}),
    s => s.api = async () => { throw Error("403"); },
  ]) {
    const state = fixture();
    mutate(state);
    await assert.rejects(publish(state.api, manual, files, "9:new"));
    assert.deepEqual(state.writes, []);
  }
  const state = fixture(true);
  state.refs[0].object = {...commit, sha: "b".repeat(40)};
  await assert.rejects(guard(state.api, pushed));
});

test("moving an annotated tag even to the same commit invalidates approval", async () => {
  const state = fixture(true);
  state.refs[0].object = {type: "tag", sha: "b".repeat(40)};
  const binding = await guard(state.api, pushed);
  state.refs[0].object = commit;
  await assert.rejects(publish(state.api, pushed, files, binding));
  assert.deepEqual(state.writes, []);
});

const older = Array.from({length: 100}, (_, i) => ({id: i + 100, tag_name: "old-" + i}));

test("publication requires exactly one unchanged draft across all pages", async () => {
  for (const afterUpload of [
    s => s.releases = [],
    s => s.releases = [{...s.draft, tag_name: "other"}],
    s => s.releases = [{...s.draft, id: 9}],
    s => s.releases = [{...s.draft, prerelease: true}],
    s => s.releases = [{...s.draft, draft: false}],
    s => s.releases = [{...s.draft, target_commitish: "other"}],
    s => s.releases = [s.draft, ...older, s.draft],
    s => s.releases = [s.draft, ...older, {...s.draft, tag_name: "other"}],
    s => s.releases = [s.draft, ...older, {...s.draft, id: 9}],
    s => s.draft.assets[0].digest = "sha256:" + "0".repeat(64),
  ]) {
    const state = fixture(true);
    state.afterUpload = afterUpload;
    await assert.rejects(publish(state.api, pushed, files, "9:" + sha), {code: "ERR_ASSERTION"});
    assert.deepEqual(state.writes, ["POST releases", "POST releases/8/assets?name=test.zip"]);
  }
});

test("changes during the final ref check stop publication before PATCH", async () => {
  for (const beforeFinalRead of [
    draft => draft.id = 9,
    draft => draft.tag_name = "other",
    draft => draft.draft = false,
    draft => draft.prerelease = true,
    draft => draft.target_commitish = "other",
    draft => draft.assets[0].digest = "sha256:" + "0".repeat(64),
    draft => draft.assets.push({...draft.assets[0]}),
  ]) {
    const state = fixture(true);
    state.beforeFinalRead = beforeFinalRead;
    await assert.rejects(publish(state.api, pushed, files, "9:" + sha), {code: "ERR_ASSERTION"});
    assert.deepEqual(state.writes, ["POST releases", "POST releases/8/assets?name=test.zip"]);
  }
});

test("publish creates only an explicitly requested tag and verifies public assets", async () => {
  for (const candidate of [manual, pushed]) {
    const state = fixture(!candidate.create);
    if (candidate.create) state.releases.push(...older);
    const binding = await guard(state.api, candidate);
    await publish(state.api, candidate, files, binding, async () => new Response("test"));
    assert.deepEqual(state.writes, [
      ...(candidate.create ? ["POST git/refs"] : []),
      "POST releases", "POST releases/8/assets?name=test.zip", "PATCH releases/8",
    ]);
  }
  const state = fixture(true);
  state.readback = {assets: []};
  await assert.rejects(publish(state.api, pushed, files, "9:" + sha));
  assert.equal(state.draft.draft, false);
  const corrupted = fixture(true);
  await assert.rejects(publish(corrupted.api, pushed, files, "9:" + sha, async () => new Response("wrong bytes")), {code: "ERR_ASSERTION"});
});

test("built ZIP and SBOM match checksums", () => {
  const manifest = JSON.parse(readFileSync("extension/manifest.json"));
  assert.equal(filesFor("v" + manifest.version).files.size, 3);
});
