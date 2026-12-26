import {highlighted, readingList, fitsDocument, hasSupportedAddressEncoding} from "../dist/selected-tabs.js";
import {cleanLink} from "../dist/clean-link.js";
import {maxImageBytes, validateImage} from "../dist/image-validation.js";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {png} from "./png.mjs";
import {runInNewContext} from "node:vm";

function loadWorker(onRequest, executeScript, timers = {setTimeout, clearTimeout}) {
  const listeners = {};
  const toolbar = {};
  const menus = [];
  const event = {addListener() {}};
  const chrome = {
    tabs: {onRemoved: event},
    scripting: {executeScript},
    contextMenus: {create(item) { menus.push(item); }, onClicked: {addListener(fn) { listeners.click = fn; }}},
    action: {
      onClicked: event,
      setTitle({title}) { toolbar.title = title; },
      setBadgeText({text}) { toolbar.badge = text; }
    },
    runtime: {
      getURL: path => "chrome-extension://example/" + path,
      onMessage: {addListener(fn) { listeners.check = fn; }},
      onInstalled: {addListener(fn) { listeners.install = fn; }},
      onConnect: event,
      connectNative() {
        let reply;
        return {
          onMessage: {addListener(fn) { reply = fn; }}, onDisconnect: event, disconnect() {},
          postMessage(request) { onRequest(request, reply); }
        };
      }
    }
  };
  const worker = readFileSync("dist/background.js", "utf8")
    .replace('import { highlighted, readingList, fitsDocument, hasSupportedAddressEncoding } from "./selected-tabs.js";', "")
    .replace('import { cleanLink } from "./clean-link.js";', "")
    .replace('import { maxImageBytes, validateImage } from "./image-validation.js";', "");
  runInNewContext(worker, {
    highlighted, readingList, fitsDocument, hasSupportedAddressEncoding, cleanLink, maxImageBytes, validateImage,
    chrome, crypto, URL, TextEncoder, Uint8Array, AbortController, btoa, ...timers
  });
  return {...listeners, toolbar, menus};
}

test("selection actions share the chosen content and attribute frames correctly", () => {
  const requests = [];
  const {click} = loadWorker((request, reply) => {
    requests.push(request);
    reply({version: 1, requestId: request.requestId, status: "cancelled"});
  });
  const selectionText = "許可\n🐱";
  const pageUrl = "https://example.com/article";
  const frameUrl = "https://example.org/embed";
  const info = {menuItemId: "selectionWithSource", pageUrl, selectionText};
  click(info);
  click({...info, frameId: 2, frameUrl});
  click({...info, frameId: 2});
  click({...info, frameId: 2, frameUrl: "about:blank"});
  click({...info, menuItemId: "selection", frameId: 2, frameUrl});
  assert.deepEqual(requests.map(({kind, payload}) => [kind, {...payload}]), [
    ["selectionWithSource", {text: selectionText, url: pageUrl}],
    ["selectionWithSource", {text: selectionText, url: frameUrl}],
    ["text", {text: selectionText}]
  ]);
});

function selectionWorker(executeScript, timers) {
  const requests = [];
  const worker = loadWorker((request, reply) => {
    requests.push({kind: request.kind, ...request.payload});
    reply({version: 1, requestId: request.requestId, status: "cancelled"});
  }, executeScript, timers);
  return {...worker, requests};
}

// Chrome serializes the injected function without its worker closure.
function readSelection({func, args}, href, document) {
  return runInNewContext(`(${func})(...args)`, {
    args, crypto, TextEncoder, location: {href}, document
  });
}

test("selection actions restore only the clicked frame's matching line breaks", async () => {
  const pageUrl = "https://example.com/article";
  const frameUrl = "https://example.com/embed";
  const calls = [];
  let live = "AirDrop 0.2.0\n许可 🐱";
  const {click, requests} = selectionWorker(async injection => {
    const {target, world} = injection;
    assert.doesNotMatch(JSON.stringify(injection.args), /example\.com|AirDrop|许可/);
    calls.push([target.tabId, [...target.frameIds], world]);
    const frameId = target.frameIds[0];
    const result = await readSelection(injection, frameId ? frameUrl : pageUrl, {getSelection: () => live});
    return [{frameId, result}];
  });
  const info = {menuItemId: "selectionWithSource", pageUrl, selectionText: "AirDrop 0.2.0 许可 🐱"};
  await click(info, {id: 7});
  await click({...info, frameId: 3, frameUrl}, {id: 7});
  live = "a\r\nb\tc\u2028d\u2029e";
  await click({...info, menuItemId: "selection", selectionText: "a  b c d e"}, {id: 7});
  assert.deepEqual(requests, [
    {kind: "selectionWithSource", text: "AirDrop 0.2.0\n许可 🐱", url: pageUrl},
    {kind: "selectionWithSource", text: "AirDrop 0.2.0\n许可 🐱", url: frameUrl},
    {kind: "text", text: live}
  ]);
  assert.deepEqual(calls, [[7, [0], "ISOLATED"], [7, [3], "ISOLATED"], [7, [0], "ISOLATED"]]);
});

test("unavailable or mismatched selections keep Brave's original text and frame URL", async () => {
  const frameUrl = "https://example.org/embed";
  const info = {menuItemId: "selectionWithSource", frameId: 4, frameUrl, selectionText: "one two"};
  const returned = [];
  const cases = [
    () => { throw Error("access denied"); },
    injection => readSelection(injection, frameUrl, {getSelection: () => "one\nsix"}),
    injection => readSelection(injection, frameUrl + "/new", {getSelection: () => "one\ntwo"}),
    () => [{frameId: 0, result: "one\ntwo"}],
    () => [{frameId: 4, result: " one\ntwo "}]
  ];
  let calls = 0;
  const {click, requests} = selectionWorker(async injection => {
    const result = await cases[calls++](injection);
    if (Array.isArray(result)) return result;
    returned.push(result);
    return [{frameId: 4, result}];
  });
  for (let i = 0; i < cases.length; i++) await click(info, {id: 7});
  assert.equal(calls, cases.length);
  assert.deepEqual(returned, [null, null]);
  assert.deepEqual(requests, cases.map(() => ({kind: info.menuItemId, text: info.selectionText, url: frameUrl})));
});

test("skip the selection read if focus moved into an editable element", async () => {
  const pageUrl = "https://example.com/";
  const info = {menuItemId: "selection", pageUrl, editable: false, selectionText: "one two"};
  const tags = ["input", "textarea", "div"];
  const reads = [];
  const returned = [];
  const {click, requests} = selectionWorker(async injection => {
    const tag = tags[returned.length];
    const result = await readSelection(injection, pageUrl, {
      activeElement: {
        matches: selector => selector.split(/,\s*/).includes(tag),
        isContentEditable: tag === "div"
      },
      getSelection() { reads.push(tag); return "one\ntwo"; }
    });
    returned.push(result);
    return [{frameId: 0, result}];
  });
  for (let i = 0; i < tags.length; i++) await click(info, {id: 7});
  assert.deepEqual(reads, []);
  assert.deepEqual(returned, tags.map(() => null));
  assert.deepEqual(requests.map(r => r.text), tags.map(() => info.selectionText));
});

test("skip page reads for other actions, editable selections and invalid sources", async () => {
  const pageUrl = "https://example.com/";
  const info = {menuItemId: "selectionWithSource", pageUrl, selectionText: "one two"};
  let calls = 0;
  const {click, requests} = selectionWorker(() => { calls++; });
  await click({...info, menuItemId: "page"}, {id: 7});
  await click({...info, menuItemId: "link", linkUrl: pageUrl}, {id: 7});
  await click({...info, editable: true}, {id: 7});
  await click({...info, frameUrl: "https://example.org/embed"}, {id: 7});
  await click({...info, pageUrl: "https://user:pass@example.com/"}, {id: 7});
  await click({...info, frameId: 3}, {id: 7});
  await click({...info, selectionText: "a ".repeat(8193)}, {id: 7});
  assert.deepEqual(requests.map(r => r.kind), ["url", "url", "selectionWithSource", "selectionWithSource"]);
  assert.equal(requests.at(-1).url, "https://example.org/embed");
  assert.equal(calls, 0);
});

test("restored UTF-8 must fit the 16 KiB limit including the source", async () => {
  const pageUrl = "https://example.com/";
  const selectionText = "a ".repeat(4096);
  const live = "a\u2028".repeat(4096);
  const {click, requests} = selectionWorker(async () => [{frameId: 0, result: live}]);
  await click({menuItemId: "selection", pageUrl, selectionText}, {id: 7});
  await click({menuItemId: "selectionWithSource", pageUrl, selectionText}, {id: 7});
  assert.deepEqual(requests.map(r => r.text), [live, selectionText]);
});

test("a stalled lookup falls back once and ignores the late result", async () => {
  const info = {menuItemId: "selection", pageUrl: "https://example.com/", selectionText: "one two"};
  const started = Promise.withResolvers();
  const lookup = Promise.withResolvers();
  const timers = new Map();
  const {click, requests} = selectionWorker(() => { started.resolve(); return lookup.promise; }, {
    setTimeout(fn, ms) { timers.set(ms, fn); return ms; },
    clearTimeout(ms) { timers.delete(ms); }
  });
  const first = click(info, {id: 7});
  await started.promise;
  const [delay, expire] = [...timers][0];
  assert.ok(delay > 0 && delay <= 3000);
  expire();
  await first;
  await click({...info, selectionText: "retry"}, {id: 7});
  lookup.resolve([{frameId: 0, result: "one\ntwo"}]);
  await new Promise(done => setImmediate(done));
  assert.deepEqual(requests.map(r => r.text), ["one two", "retry"]);
  assert.equal(timers.size, 0);
});

test("selection lookup holds the busy state through cancellation and retry", async () => {
  const pageUrl = "https://example.com/";
  const info = {menuItemId: "selection", pageUrl, selectionText: "one two"};
  const results = [];
  let calls = 0;
  const started = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const {click, check, toolbar, requests} = selectionWorker(() => {
    calls++;
    started.resolve();
    return pending.promise;
  });
  const first = click(info, {id: 7});
  click(info, {id: 7});
  check("check-setup", {url: "chrome-extension://example/setup.html"}, status => results.push(status));
  await started.promise;
  assert.equal(calls, 1);
  assert.deepEqual(requests, []);
  assert.deepEqual(results, ["busy"]);
  assert.equal(toolbar.badge, "!");
  pending.resolve([{frameId: 0, result: "one\ntwo"}]);
  await first;
  assert.equal(toolbar.badge, "");
  await click(info, {id: 7});
  assert.deepEqual(requests.map(r => r.text), ["one\ntwo", "one\ntwo"]);
});

test("setup distinguishes older helpers and ignores unrelated ping replies", () => {
  const setup = "chrome-extension://example/setup.html";
  let capabilities;
  const {check} = loadWorker(({requestId, action}, reply) => {
    assert.equal(action, "ping");
    reply({version: 1, requestId: "unrelated", status: "ready"});
    reply({version: 1, requestId, status: "ready", capabilities});
  });
  const results = [];
  const run = () => check("check-setup", {url: setup}, status => results.push(status));
  run();
  capabilities = ["selectionWithSource"];
  run();
  capabilities = ["selectionWithSource", "png"];
  run();
  capabilities = ["selectionWithSource", "png", "tabs"];
  run();
  assert.deepEqual(results, ["legacy", "no-png", "no-tabs", "ready"]);
});

test("completion and legacy shared replies clear busy feedback without claiming delivery", () => {
  for (const status of ["completed", "shared"]) {
    let finish;
    const {click, toolbar} = loadWorker(({requestId}, reply) => {
      finish = () => reply({version: 1, requestId, status});
    });
    const share = () => click({menuItemId: "page", pageUrl: "https://example.com/"});
    share();
    share();
    assert.equal(toolbar.badge, "!");
    finish();
    assert.deepEqual(toolbar, {title: "AirDrop current page", badge: ""});
  }
});

test("an accepted share blocks setup and a second share until cancellation", () => {
  const actions = [];
  const results = [];
  let cancel;
  const {click, check, toolbar} = loadWorker(({action, requestId}, reply) => {
    actions.push(action);
    const response = {version: 1, requestId};
    if (action === "ping") {
      reply({...response, status: "ready", capabilities: ["selectionWithSource", "png", "tabs"]});
      return;
    }
    reply({...response, status: "accepted"});
    if (actions.length === 1) cancel = () => reply({...response, status: "cancelled"});
    else reply({...response, status: "shared"});
  });
  const share = () => click({menuItemId: "selection", selectionText: "許可\n🐱"});
  const setup = {url: "chrome-extension://example/setup.html"};
  const run = () => check("check-setup", setup, status => results.push(status));

  share();
  run();
  share();
  try {
    assert.deepEqual(toolbar, {title: "AirDrop: wait for the current request to finish", badge: "!"});
  } finally {
    cancel();
  }
  assert.deepEqual(toolbar, {title: "AirDrop current page", badge: ""});
  run();
  share();
  assert.deepEqual(results, ["busy", "ready"]);
  assert.deepEqual(actions, ["share", "ping", "share"]);
});

const regular = {incognito: false};
const image = {menuItemId: "image", pageUrl: "https://example.org/page", srcUrl: "https://example.org/p.png"};
function imageWorker(fetch, timers = {}) {
  const requests = [];
  const worker = loadWorker((request, reply) => {
    requests.push(request);
    reply({version: 1, requestId: request.requestId, status: "cancelled"});
  }, undefined, {fetch, setTimeout, clearTimeout, ...timers});
  return {...worker, requests};
}

function response(bytes = png(), headers = {}) {
  return {url: image.srcUrl, status: 200, redirected: false,
    headers: new Headers({"Content-Type": "image/png", ...headers}),
    body: new Response(bytes).body};
}

test("image menu downloads only the clicked PNG and sends only bytes", async () => {
  const calls = [];
  const {install, menus, click, requests} = imageWorker(async (url, options) => {
    calls.push([url, options]);
    return response();
  });
  install();
  assert.deepEqual([...menus.find(m => m.id === "image").contexts], ["image"]);
  await click({...image, linkUrl: "https://example.org/other", frameId: 0, frameUrl: image.pageUrl}, regular);
  assert.equal(calls.length, 1);
  const [[url, options]] = calls;
  assert.equal(url, image.srcUrl);
  assert.equal(options.credentials, "omit");
  assert.equal(options.referrerPolicy, "no-referrer");
  assert.equal(options.redirect, "error");
  assert.equal(options.cache, "no-store");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].kind, "png");
  assert.deepEqual({...requests[0].payload}, {base64: png().toString("base64")});
});

test("blocked image targets never start a request", async () => {
  let calls = 0;
  const {click, requests, toolbar} = imageWorker(() => { calls++; });
  for (const tab of [undefined, {}, {incognito: true}]) await click(image, tab);
  for (const changes of [
    {frameId: 4}, {frameId: 0, frameUrl: "https://other.org/"}, {frameUrl: image.pageUrl}, {pageUrl: undefined}, {pageUrl: "about:blank"},
    {pageUrl: "http://example.org/", srcUrl: "http://example.org/image"},
    ...[undefined, "data:image/png,test", "file:///private/test", "blob:https://example.org/id",
        "https://other.example.org/img", "https://user@example.org/img", image.srcUrl + "?secret",
        image.srcUrl + "#fragment", image.srcUrl + "x".repeat(8192),
        "https://localhost/img", "https://127.0.0.1/img"].map(srcUrl => ({srcUrl})),
    ...["https://127.0.0.1/", "https://[::1]/", "https://localhost/", "https://example.org:8443/"]
      .map(pageUrl => ({pageUrl, srcUrl: pageUrl + "image.png"}))
  ]) {
    await click({...image, ...changes}, regular);
    assert.equal(toolbar.badge, "!");
  }
  assert.equal(calls, 0);
  assert.equal(requests.length, 0);
});

test("inaccessible, redirected, malformed and oversized responses abort without a native request", async () => {
  for (const result of [
    null, {...response(), status: 403}, {...response(), status: 206},
    {...response(), redirected: true}, {...response(), url: image.srcUrl + "/other"},
    response(png(), {"Content-Type": "image/jpeg"}), response(Buffer.from("not a png")),
    response(png(), {"Content-Length": "81921"}),
    {...response(), body: new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(81920));
        controller.enqueue(new Uint8Array(1));
        // Leave open. Must reject before asking for another chunk.
      }
    })}
  ]) {
    let signal;
    const {click, requests, toolbar} = imageWorker(async (_, options) => {
      signal = options.signal;
      if (!result) throw Error("private diagnostic");
      return result;
    });
    await click(image, regular);
    assert.ok(signal.aborted);
    assert.equal(requests.length, 0);
    assert.equal(toolbar.badge, "!");
    assert.doesNotMatch(toolbar.title, /private|example/);
    await click({menuItemId: "page", pageUrl: image.pageUrl});
    assert.equal(requests[0].kind, "url");
  }
});

test("stalled downloads hold the busy state and time out", async () => {
  let expire;
  const {click, requests, toolbar} = imageWorker((_, {signal}) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(Error()));
  }), {setTimeout(fn, ms) { if (ms === 10000) expire = fn; }});
  const pending = click(image, regular);
  const page = {menuItemId: "page", pageUrl: image.pageUrl};
  await click(page);
  assert.match(toolbar.title, /wait/);
  expire();
  await pending;
  assert.equal(requests.length, 0);
  await click(page);
  assert.equal(requests.length, 1);
});

test("an older helper rejecting PNG shows upgrade advice without retrying or sharing a URL", async () => {
  const actions = [];
  const {click, toolbar} = loadWorker(({kind, requestId}, reply) => {
    actions.push(kind);
    reply({version: 1, requestId, status: "error", error: {code: "INVALID_REQUEST"}});
  }, undefined, {setTimeout, clearTimeout, fetch: async () => response()});
  await click(image, regular);
  assert.match(toolbar.title, /matching helper/);
  await click({menuItemId: "link", linkUrl: image.pageUrl});
  assert.deepEqual(actions, ["png", "url"]);
});
