import assert from "node:assert/strict";
import {test} from "node:test";
import {png} from "./png.mjs";
import {cleanLink} from "../dist/clean-link.js";

test("cleaning preserves unrelated bytes, duplicate values, order and fragments", () => {
  const original = "https://example.test/path?ref=one+two&UTM_source=x&x=%2b%2B&x=&x&%75tm_medium=y&fbclid=z&x=~&fbclid=c#part?utm_source=a";
  assert.deepEqual(cleanLink(original), {
    url: "https://example.test/path?ref=one+two&x=%2b%2B&x=&x&x=~#part?utm_source=a",
    removed: ["utm_source", "utm_medium", "fbclid"],
    protected: false
  });
  assert.equal(cleanLink("https://example.test/?gclid=x#about").url, "https://example.test/#about");
  assert.equal(cleanLink("https://example.test/?a=1&&gclid=x&").url, "https://example.test/?a=1&&");
  for (const original of [
    "https://example.test/",
    "https://example.test/?",
    "https://example.test/?utm_custom=1&source=x&not_fbclid=x",
    "https://example.test/#a?utm_source=x"
  ]) {
    assert.deepEqual(cleanLink(original), {url: original, removed: [], protected: false});
  }
});

test("signature and access markers or ambiguous encoding prevent all edits", () => {
  for (const field of [
    "X-Amz-Signature=foo", "X-Goog-Credential=bar", "s%69g=baz", "Signature=foo",
    "Policy=foo", "Key-Pair-Id=bar", "expires=123", "token=x", "x=a;sig=b", "bad%xx=1"
  ]) {
    const url = "https://example.test/?utm_source=test&" + field + "#part";
    assert.deepEqual(cleanLink(url), {url, removed: [], protected: true});
  }
});

const previewUrl = "chrome-extension://test/preview.html";
const created = [];
const sent = [];

function event() {
  const callbacks = [];
  return {
    addListener(callback) { callbacks.push(callback); },
    emit(...args) { return Promise.all(callbacks.map(callback => callback(...args))); }
  };
}

const connections = event();
const menuClicks = event();
const toolbar = event();
const closedTabs = event();
let nativeReplies;
let actionTitle;
globalThis.chrome = {
  action: {setBadgeText() {}, setTitle({title}) { actionTitle = title; }, onClicked: toolbar},
  contextMenus: {onClicked: menuClicks},
  tabs: {
    create(options) {
      created.push(options);
      return Promise.resolve({id: created.length});
    },
    onRemoved: closedTabs
  },
  runtime: {
    id: "test",
    getURL: file => "chrome-extension://test/" + file,
    onInstalled: event(),
    onConnect: connections,
    onMessage: event(),
    connectNative() {
      nativeReplies = event();
      return {
        onMessage: nativeReplies, onDisconnect: event(),
        postMessage(request) { sent.push(request); },
        disconnect() {}
      };
    }
  }
};
await import("../dist/background.js");

function connect(from = {}) {
  const replies = [];
  const port = {
    name: "clean-link-preview",
    sender: {id: "test", url: previewUrl, frameId: 0, tab: {id: created.length}, ...from},
    onMessage: event(),
    onDisconnect: event(),
    postMessage(reply) { replies.push(reply); }
  };
  connections.emit(port);
  return {
    async send(action) {
      await port.onMessage.emit(action);
      return replies.shift();
    },
    disconnect() { return port.onDisconnect.emit(); }
  };
}

function click(info, tab = {incognito: false, windowId: 42}) {
  return menuClicks.emit(info, tab);
}

function finishShare() {
  nativeReplies.emit({version: 1, requestId: sent.at(-1).requestId, status: "cancelled"});
}

test("the correct preview document can confirm exactly one choice", async () => {
  const original = "https://example.test/path?utm_source=x&other=%2b#part";
  const cleaned = "https://example.test/path?other=%2b#part";
  click({menuItemId: "clean-page", pageUrl: original});
  assert.deepEqual(created.at(-1), {url: previewUrl, windowId: 42});
  assert.deepEqual(await connect().send("preview-clean"), {status: "expired"});
  assert.deepEqual(await connect({tab: {id: 0}}).send("preview-read"), {status: "expired"});
  assert.deepEqual(await connect({url: "https://example.test/"}).send("preview-read"), undefined);
  const first = connect();
  const preview = await first.send("preview-read");
  assert.equal(preview.status, "ready");
  assert.equal(preview.domain, "example.test");
  assert.equal(preview.url, cleaned);
  assert.equal(preview.original, original);
  assert.deepEqual(preview.removed, ["utm_source"]);
  assert.ok(preview.expiresAt > Date.now());
  assert.deepEqual(await first.send("preview-current"), {status: "current"});
  assert.equal(sent.length, 0);
  assert.deepEqual(await connect().send("preview-clean"), {status: "expired"});
  const results = await Promise.all([first.send("preview-clean"), first.send("preview-original")]);
  assert.deepEqual(results.map(result => result.status).sort(), ["expired", "requested"]);
  assert.deepEqual(sent.map(request => request.payload), [{url: cleaned}]);
  finishShare();

  click({menuItemId: "clean-link", linkUrl: original, pageUrl: "https://different.test/"});
  const link = connect();
  assert.deepEqual((await link.send("preview-read")).removed, ["utm_source"]);
  assert.deepEqual(await link.send("preview-original"), {status: "requested"});
  assert.deepEqual(sent.at(-1).payload, {url: original});
  finishShare();
});

test("cancel, superseded or closed tabs, and credential URLs cannot send", async () => {
  const url = "https://example.test/?utm_source=x";
  const before = sent.length;
  const beforeTabs = created.length;
  click({menuItemId: "clean-page", pageUrl: "https://user:pass@example.test/"});
  click({menuItemId: "clean-page", pageUrl: url}, {incognito: true});
  click({menuItemId: "clean-link", linkUrl: url}, {incognito: true});
  assert.equal(created.length, beforeTabs);

  click({menuItemId: "clean-page", pageUrl: url});
  const stale = connect();
  await stale.send("preview-read");
  click({menuItemId: "clean-page", pageUrl: url});
  assert.deepEqual(await stale.send("preview-original"), {status: "expired"});
  const cancelled = connect();
  await cancelled.send("preview-read");
  assert.deepEqual(await cancelled.send("preview-cancel"), {status: "cancelled"});
  assert.deepEqual(await cancelled.send("preview-original"), {status: "expired"});

  click({menuItemId: "clean-page", pageUrl: url});
  const closed = connect();
  await closed.send("preview-read");
  closedTabs.emit(created.length);
  assert.deepEqual(await closed.send("preview-original"), {status: "expired"});

  click({menuItemId: "clean-page", pageUrl: url});
  const disconnected = connect();
  await disconnected.send("preview-read");
  await disconnected.disconnect();
  assert.deepEqual(await connect().send("preview-original"), {status: "expired"});
  assert.equal(sent.length, before);
});

test("clean-link previews reject unsupported encodings before offering a choice", async () => {
  const before = sent.length;
  const beforeTabs = created.length;
  await click({menuItemId: "clean-page", pageUrl: "https://example.test/?item[]=1&utm_medium=abc"});
  assert.equal(created.length, beforeTabs);
  assert.equal(sent.length, before);
  assert.equal(actionTitle, "AirDrop: unsupported link encoding");

  const original = "https://[::1]/?item%5B%5D=1&utm_medium=abc";
  await click({menuItemId: "clean-link", linkUrl: original});
  const preview = connect();
  const result = await preview.send("preview-read");
  assert.equal(result.original, original);
  assert.equal(result.url, "https://[::1]/?item%5B%5D=1");
  assert.equal((await preview.send("preview-clean")).status, "requested");
  assert.deepEqual(sent.at(-1).payload, {url: result.url});
  finishShare();
});

test("signed preview offers the original and existing toolbar shares directly", async () => {
  const url = "https://example.test/?sig=foo&utm_source=x#part";
  const before = sent.length;
  click({menuItemId: "clean-link", linkUrl: url});
  const signed = connect();
  const preview = await signed.send("preview-read");
  assert.equal(preview.status, "ready");
  assert.equal(preview.url, url);
  assert.deepEqual(preview.removed, []);
  assert.equal(preview.protected, true);
  assert.deepEqual(await signed.send("preview-clean"), {status: "expired"});
  assert.equal(sent.length, before);
  toolbar.emit({url});
  assert.deepEqual(await signed.send("preview-original"), {status: "busy"});
  finishShare();
  assert.deepEqual(await signed.send("preview-original"), {status: "requested"});
  assert.deepEqual(sent.slice(before).map(request => request.payload), [{url}, {url}]);
  finishShare();
});

test("a PNG transfer holds the preview until cancellation and native BUSY requires a fresh choice", async t => {
  const before = sent.length;
  const pageUrl = "https://example.test/?utm_source=test";
  const srcUrl = "https://example.test/photo.png";
  t.mock.method(globalThis, "fetch", async () => ({
    url: srcUrl, status: 200, headers: new Headers({"Content-Type": "image/png"}),
    body: new Response(png()).body
  }));
  await click({menuItemId: "clean-page", pageUrl});
  const preview = connect();
  assert.equal((await preview.send("preview-read")).status, "ready");
  await click({menuItemId: "image", pageUrl, srcUrl});
  assert.equal(sent.at(-1).kind, "png");
  assert.equal((await preview.send("preview-clean")).status, "busy");
  finishShare();
  assert.equal((await preview.send("preview-clean")).status, "requested");
  await nativeReplies.emit({version: 1, requestId: sent.at(-1).requestId, status: "error", error: {code: "BUSY"}});
  assert.equal((await preview.send("preview-original")).status, "expired");
  assert.equal(sent.length, before + 2);

  await click({menuItemId: "clean-page", pageUrl});
  const retry = connect();
  await retry.send("preview-read");
  assert.equal((await retry.send("preview-clean")).status, "requested");
  assert.deepEqual(sent.at(-1).payload, {url: "https://example.test/"});
  finishShare();
});

test("a decision received after the preview deadline cannot share", async t => {
  const before = sent.length;
  click({menuItemId: "clean-page", pageUrl: "https://example.test/?utm_source=x"});
  const port = connect();
  const preview = await port.send("preview-read");
  t.mock.method(Date, "now", () => preview.expiresAt);
  assert.deepEqual(await port.send("preview-clean"), {status: "expired"});
  assert.equal(sent.length, before);
  await port.disconnect();
});
