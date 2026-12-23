import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {fitsDocument, readingList} from "../dist/selected-tabs.js";

function event() {
  const handlers = [];
  return {
    addListener(handler) { handlers.push(handler); },
    emit(...args) { return Promise.all(handlers.map(fn => fn(...args))); }
  };
}

const tab = (id, changes = {}) => ({
  id, index: id, windowId: 12, incognito: false, highlighted: true,
  title: "Page " + id, url: "https://example.test/" + id, ...changes
});
const sent = [], queries = [], windows = [], menus = [];
let selection, granted, requests = 0, nativeReply, badge;
const chrome = globalThis.chrome = {
  action: {onClicked: event(), setTitle() {}, setBadgeText({text}) { badge = text; }},
  contextMenus: {onClicked: event(), create(item) { menus.push(item); }},
  tabs: {
    onRemoved: event(),
    async create() { return tab(90); },
    async query(filter) {
      queries.push(filter);
      return selection;
    }
  },
  windows: {
    async create(options) {
      windows.push(options);
      return {tabs: [tab(100 + windows.length)]};
    }
  },
  permissions: {
    async contains() { return false; },
    async request(options) {
      requests++;
      assert.deepEqual(options, {permissions: ["tabs"]});
      return granted;
    }
  },
  runtime: {
    id: "fixture", getURL: path => "chrome-extension://fixture/" + path,
    onConnect: event(), onMessage: event(), onInstalled: event(),
    connectNative() {
      nativeReply = event();
      return {
        onMessage: nativeReply, onDisconnect: event(), disconnect() {},
        postMessage(request) { sent.push(request); }
      };
    }
  }
};
await import("../dist/background.js");
function open(tabs, from = tab(1)) {
  selection = tabs;
  return chrome.contextMenus.onClicked.emit({menuItemId: "tabs"}, from);
}

function finish(status = "cancelled", code) {
  return nativeReply.emit({version: 1, requestId: sent.at(-1).requestId, status, error: {code}});
}

// Exercise the built preview with only synthetic DOM nodes and paired extension ports.
function node() {
  return {
    children: [], append(...items) { this.children.push(...items); },
    replaceChildren() { this.children = []; },
    addEventListener(name, callback) { this[name] = callback; },
    querySelectorAll() { return this.children.map(item => item.children.at(-1)); }
  };
}
let instance = 0;
const flush = () => new Promise(resolve => setImmediate(resolve));
async function preview(id = 100 + windows.length) {
  const nodes = {};
  globalThis.document = {
    querySelector(key) { return nodes[key] = node(); },
    createElement: node
  };
  const toPage = event(), toWorker = event(), close = event();
  chrome.runtime.connect = ({name}) => {
    chrome.runtime.onConnect.emit({
      name, sender: {id: "fixture", frameId: 0, url: chrome.runtime.getURL("preview.html"), tab: tab(id)},
      onDisconnect: close, onMessage: toWorker,
      postMessage(result) { toPage.emit(structuredClone(result)); }
    });
    return {
      onMessage: toPage, onDisconnect: event(),
      postMessage(message) { toWorker.emit(message); },
      disconnect() { close.emit(); }
    };
  };
  await import("../dist/preview.js?fixture=" + ++instance);
  await flush();
  return {
    nodes,
    async click(key) { await nodes["#" + key].click(); await flush(); },
    send: value => toWorker.emit(value)
  };
}

test("optional access is isolated to an explicit regular multi-tab action", async () => {
  const manifest = JSON.parse(readFileSync("dist/manifest.json"));
  assert.deepEqual(manifest.optional_permissions, ["tabs"]);
  assert.ok(!manifest.permissions.includes("tabs"));
  await chrome.runtime.onInstalled.emit();
  assert.deepEqual(menus.find(item => item.id === "tabs").contexts, ["action"]);
  await open([], tab(1, {incognito: true}));
  await open([], {});
  assert.equal(queries.length, 0);
  await open([tab(1)]);
  await open([tab(1), tab(2, {incognito: true}), tab(3, {windowId: 13}), tab(4, {highlighted: false})]);
  await open([tab(2), tab(3)]);
  await open(Array.from({length: 21}, (_, i) => tab(i)));
  assert.equal(windows.length, 0);
  assert.equal(requests, 0);
});

test("denying the explicit prompt leaves direct toolbar sharing intact", async () => {
  granted = false;
  await open([tab(1), tab(2, {url: undefined, title: undefined})]);
  const page = await preview();
  assert.equal(requests, 0);
  assert.equal(page.nodes["#permission"].hidden, false);
  await page.click("allow");
  assert.equal(requests, 1);
  assert.match(page.nodes["#status"].textContent, /toolbar/);
  assert.equal(sent.length, 0);
  await chrome.action.onClicked.emit(tab(1));
  assert.deepEqual(sent.at(-1).payload, {url: tab(1).url});
  await finish();
});

test("a changed selection during the prompt cannot substitute other tabs", async () => {
  granted = true;
  const before = sent.length;
  await open([tab(1), tab(2, {url: undefined})]);
  const page = await preview();
  selection = [tab(1), tab(3)];
  await page.click("allow");
  assert.match(page.nodes["#status"].textContent, /expired/);
  await page.send("tabs-share");
  assert.equal(sent.length, before);
});

test("a delayed tab query cannot replace a newer clean-link preview", async () => {
  const before = windows.length;
  const query = Promise.withResolvers();
  const older = open(query.promise);
  await chrome.contextMenus.onClicked.emit({menuItemId: "clean-link", linkUrl: tab(3).url}, tab(3));
  const clean = await preview(90);
  query.resolve([tab(1), tab(2)]);
  await older;
  assert.equal(windows.length, before);
  assert.equal(clean.nodes["#url"].textContent, tab(3).url);
  await clean.click("cancel");
});

test("late permission results and errors cannot affect a newer tab preview", async t => {
  for (const fail of [false, true]) {
    const check = Promise.withResolvers();
    const started = Promise.withResolvers();
    t.mock.method(chrome.permissions, "contains", () => {
      started.resolve();
      return check.promise;
    }, {times: 1});
    const older = open([tab(1), tab(2, {title: undefined})]);
    await started.promise;
    await open([tab(1), tab(3)]);
    const current = await preview();
    const count = windows.length;
    if (fail) check.reject(Error());
    else check.resolve(false);
    await older;
    assert.equal(windows.length, count);
    assert.equal(badge, "");
    assert.equal(current.nodes["#entries"].children.length, 2);
    await current.click("cancel");
  }
});

test("preview preserves order and filters scope, explains skips, removes and sends once", async () => {
  const before = sent.length;
  granted = true;
  await open([tab(1), tab(2, {url: undefined}), tab(3), tab(4), tab(5)]);
  assert.equal(windows.at(-1).url, chrome.runtime.getURL("preview.html"));
  const wrong = await preview(0);
  assert.match(wrong.nodes["#status"].textContent, /expired/);
  const page = await preview();
  const {nodes} = page;
  selection = [
    tab(5, {title: "<b>Five</b>"}), tab(4, {url: "https://user:private@example.test/"}),
    tab(3, {url: "brave://settings/"}), tab(2), tab(1),
    tab(6, {highlighted: false}), tab(7, {incognito: true}), tab(8, {windowId: 22})
  ];
  await page.click("allow");
  for (const query of queries) assert.deepEqual(query, {windowId: 12, highlighted: true});
  const rows = nodes["#entries"];
  assert.deepEqual(rows.children.map(item => item.children[0].textContent), ["Page 1", "Page 2", "<b>Five</b>"]);
  assert.match(nodes["#skipped"].textContent, /HTTP.*credentials/);
  assert.doesNotMatch(nodes["#skipped"].textContent, /private|settings/);
  rows.children[1].children[2].click();
  await flush();
  assert.equal(rows.children.length, 2);
  assert.equal(sent.length, before);
  await page.click("share");
  await page.send("tabs-share");
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1).kind, "tabs");
  assert.deepEqual(sent.at(-1).payload, {entries: [
    {title: "Page 1", url: tab(1).url}, {title: "<b>Five</b>", url: tab(5).url}
  ]});
  assert.equal(rows.children.length, 0);
  await chrome.action.onClicked.emit(tab(1));
  assert.equal(badge, "!");
  assert.equal(sent.length, before + 1);
  await finish();
  assert.equal(badge, "");
});

test("unsupported URL encodings are skipped without dropping valid IPv6 or escaped URLs", () => {
  const urls = ["https://example.test/?x[]=1", "https://example.test/#x#y", "https://example.test/%zz",
    "https://[::1]/", "https://example.test/?x%5B%5D=1"];
  const batch = readingList(urls.map((url, id) => tab(id, {url})));
  assert.deepEqual(batch.entries.map(entry => entry.url), urls.slice(3));
  assert.equal(batch.skipped.length, 3);
});

test("limits hold at confirmation, removal can restore eligibility, cancel clears the preview", async () => {
  const before = sent.length;
  const count = requests;
  const entry = {title: "界".repeat(170) + "ab", url: "https://example.test/".padEnd(7680, "a")};
  assert.ok(fitsDocument(Array(4).fill(entry)));
  assert.equal(readingList([tab(1, {...entry, title: entry.title + "x"}), tab(2, {url: entry.url + "a".repeat(513)})]).entries.length, 0);
  await open([1, 2, 3, 4, 5].map(id => tab(id, entry)));
  const page = await preview();
  assert.equal(requests, count);
  assert.equal(page.nodes["#share"].disabled, true);
  await page.send("tabs-share");
  const rows = page.nodes["#entries"];
  rows.children[0].children[2].click();
  await flush();
  assert.equal(page.nodes["#share"].disabled, false);
  await page.click("cancel");
  assert.equal(rows.children.length, 0);
  await page.send("tabs-share");
  assert.equal(sent.length, before);
});

test("empty lists and closed previews never send, busy shares can retry after cancellation", async () => {
  const before = sent.length;
  await open([tab(1, {url: "file:///tmp/test"}), tab(2, {url: "about:blank"})]);
  const empty = await preview();
  assert.equal(empty.nodes["#share"].disabled, true);
  await empty.send("tabs-share");
  await chrome.tabs.onRemoved.emit(100 + windows.length);
  await empty.send("tabs-share");
  assert.equal(sent.length, before);
  await open([tab(1), tab(2)]);
  const page = await preview();
  await chrome.action.onClicked.emit(tab(1));
  await page.click("share");
  assert.match(page.nodes["#status"].textContent, /Wait/);
  assert.equal(sent.length, before + 1);
  await finish();
  await page.click("share");
  assert.equal(sent.at(-1).kind, "tabs");
  await finish("error", "INVALID_REQUEST");
  assert.equal(badge, "!");
  assert.equal(sent.length, before + 2);
});
