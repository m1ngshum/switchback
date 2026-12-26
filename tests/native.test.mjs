import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {mkdirSync, readdirSync, readFileSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {deflateSync} from "node:zlib";
import {chunk, png} from "./png.mjs";

const host = join(homedir(), "Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts/app.braveairdrop.host");
const origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/";
const requestId = randomUUID();
const ping = {version: 1, requestId, action: "ping"};
const request = {...ping, action: "share", kind: "url", payload: {url: "https://example.com/"}};

function frame(body) {
  const data = Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(data.length);
  return Buffer.concat([length, data]);
}

function invoke(input, caller = origin) {
  const {status, stdout, error} = spawnSync(host, [caller], {input, timeout: 5000});
  assert.ifError(error);
  assert.equal(status, 0);
  assert.equal(stdout.readUInt32LE(), stdout.length - 4);
  return JSON.parse(stdout.subarray(4));
}

test("installer restricts the executable and manifest to the installing user", () => {
  assert.equal(statSync(host).mode & 0o777, 0o700);
  assert.equal(statSync(host + ".json").mode & 0o777, 0o600);
  const chromeManifest = join(homedir(), "Library/Application Support/Google/Chrome/NativeMessagingHosts/app.braveairdrop.host.json");
  const braveManifest = readFileSync(host + ".json", "utf8");
  const registration = JSON.parse(braveManifest);
  assert.equal(registration.name, "app.braveairdrop.host");
  assert.equal(registration.description, "Switchback native messaging helper");
  assert.deepEqual(registration.allowed_origins, [origin]);
  assert.equal(readFileSync(chromeManifest, "utf8"), braveManifest);
  assert.equal(statSync(chromeManifest).mode & 0o777, 0o600);
});

test("registered caller gets a correlated ping; other origins are rejected", () => {
  assert.deepEqual(invoke(frame(ping)), {version: 1, requestId, status: "ready", capabilities: ["selectionWithSource", "png", "tabs"]});
  assert.equal(invoke(frame(ping), origin.replace("abcd", "aaaa")).error.code, "UNAUTHORIZED");
});

test("rejects UTF-16 JSON even when it contains a valid ping", () => {
  const body = Buffer.from(JSON.stringify(ping), "utf16le");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  assert.equal(invoke(Buffer.concat([header, body])).error?.code, "INVALID_REQUEST");
});

test("invalid and truncated frames cannot invoke AppKit", () => {
  for (const input of [Buffer.alloc(3), Buffer.alloc(4), Buffer.from([1, 0, 2, 0]), frame(ping).subarray(0, -1), frame("{")]) {
    assert.equal(invoke(input).error.code, "INVALID_REQUEST");
  }
});

test("rejects unsupported protocol, content and excessive UTF-8", () => {
  for (const body of [
    {...ping, version: true}, {...ping, version: 2}, {...ping, action: "execute"},
    {...request, payload: {url: "file:///etc/passwd"}},
    {...request, payload: {url: "https://user:password@example.com"}},
    {...request, payload: {url: "https://example.com/\n"}},
    {...request, kind: "file", payload: {file: "/tmp/example"}},
    {...request, kind: "text", payload: {text: "界".repeat(6000)}},
    {...request, payload: {...request.payload, extra: "unexpected"}}
  ]) {
    assert.deepEqual(invoke(frame(body)), {version: 1, requestId, status: "error", error: {code: "INVALID_REQUEST"}});
  }
});

test("selection with source rejects invalid or oversized payloads before AppKit", () => {
  const share = {...request, kind: "selectionWithSource"};
  const url = "https://example.com/";
  for (const payload of [
    {text: "valid"},
    {text: "", url},
    {text: "valid", url, extra: "unexpected"},
    {text: "valid", url: "file:///etc/passwd"},
    {text: "valid", url: "https://user:password@example.com/"},
    {text: "valid", url: "https://example.com/\n"},
    {text: "valid", url: url + "a".repeat(8192)},
    {text: "界".repeat(5460), url}
  ]) {
    assert.deepEqual(invoke(frame({...share, payload})), {
      version: 1, requestId, status: "error", error: {code: "INVALID_REQUEST"}
    });
  }
});

// All PNG and reading list requests run through the fixture, never the installed AirDrop service.
function simulate(payload, outcome, kind = "png") {
  const parent = join(homedir(), "image-fixture");
  mkdirSync(parent, {recursive: true});
  const input = frame({...request, kind, payload});
  assert.ok(input.length - 4 <= 131072);
  const result = spawnSync(join(homedir(), "image-test"), [parent, outcome], {input, timeout: 5000});
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.toString());
  assert.deepEqual(readdirSync(parent), []);
  if (outcome === "disconnect") {
    assert.equal(result.stdout.length, 0);
    return;
  }
  assert.equal(result.stdout.readUInt32LE(), result.stdout.length - 4);
  return JSON.parse(result.stdout.subarray(4));
}

test("private PNG staging cleans up after completion, cancellation, failure and stdin EOF", () => {
  for (const status of ["completed", "cancelled", "error", "disconnect"]) {
    const reply = simulate({base64: png().toString("base64")}, status);
    if (status !== "disconnect") {
      assert.equal(reply.requestId, requestId);
      assert.equal(reply.status, status);
      if (status === "error") assert.equal(reply.error.code, "SHARE_FAILED");
    }
  }
  const rgb = png({width: 1024, height: 1024, color: 2, raw: Buffer.alloc(3073 * 1024)});
  assert.equal(simulate({base64: rgb.toString("base64")}, "completed").status, "completed");
});

test("helper independently rejects unsupported PNGs, malformed bytes and extra fields", () => {
  const corrupt = png();
  corrupt[29] ^= 1;
  const oversized = png({width: 262, height: 104, color: 2,
    compressed: deflateSync(Buffer.alloc(787 * 104), {level: 0})});
  assert.ok(oversized.length > 81920);
  const base64 = png().toString("base64");
  for (const payload of [
    {base64, path: "/tmp/example"}, {url: "https://example.org/test.png"}, {base64: "!!"},
    ...[corrupt, oversized, png().subarray(0, -1), png({width: 1025}), png({height: 0}),
        png({extra: chunk("tEXt")}), png({interlace: 1}), png({color: 3}),
        png({raw: Buffer.alloc(4)}), png({raw: Buffer.alloc(6)}), png({raw: Buffer.alloc(5, 5)}),
        png({compressed: Buffer.concat([deflateSync(Buffer.alloc(5)), Buffer.of(0)])})]
      .map(bytes => ({base64: bytes.toString("base64")}))
  ]) {
    assert.equal(simulate(payload, "reject").error.code, "INVALID_REQUEST");
  }
});

test("one ordered, escaped reading list is staged privately and removed on every delegate exit", () => {
  const entries = [
    {title: "測試 <script>&\"'", url: "https://example.test/?x=1&y=2"},
    {title: "Second", url: "http://second.test/"}
  ];
  for (const outcome of ["completed", "cancelled", "error", "disconnect"]) {
    const reply = simulate({entries}, outcome, "tabs");
    if (outcome !== "disconnect") {
      assert.equal(reply.requestId, requestId);
      assert.equal(reply.status, outcome);
    }
  }
});

test("reading lists reject invalid entries, paths, raw HTML and excessive count or bytes", () => {
  const entry = {title: "Test", url: "https://example.test/"};
  for (const payload of [
    {entries: []}, {entries: Array(21).fill(entry)}, {html: "<a>"},
    {entries: [entry], path: "/tmp/file"}, {entries: [{...entry, extra: "unexpected"}]},
    {entries: Array(5).fill({...entry, url: entry.url + "x".repeat(7000)})},
    ...[{title: 42}, {title: ""}, {title: "界".repeat(171)}, {url: "javascript:alert(1)"},
        {url: "file:///tmp/file"}, {url: "brave://settings"}, {url: "https://user:pass@example.test/"},
        {url: "https://example.test/\n"}, {url: entry.url + "a".repeat(8192)}]
      .map(changes => ({entries: [entry, {...entry, ...changes}]}))
  ]) {
    assert.equal(simulate(payload, "reject", "tabs").error.code, "INVALID_REQUEST");
  }
});
