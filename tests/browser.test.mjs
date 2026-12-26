import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {chromium} from "playwright";
import {png} from "./png.mjs";

async function launch(t, fixture = false) {
  const home = mkdtempSync(join(tmpdir(), "switchback-browser-"));
  let context;
  t.after(async () => {
    try { await context?.close(); }
    finally { rmSync(home, {recursive: true, force: true}); }
  });
  const dir = join(home, "extension");
  execFileSync("unzip", ["-q", ".build/switchback.zip", "-d", dir]);
  if (fixture) {
    // Synthetic menu events cannot grant activeTab. Restrict access to our routed origin.
    const file = join(dir, "manifest.json");
    const manifest = JSON.parse(readFileSync(file));
    manifest.host_permissions = ["https://sample.test/*"];
    writeFileSync(file, JSON.stringify(manifest));
  }
  const env = {...process.env, HOME: home, CFFIXED_USER_HOME: home};
  context = await chromium.launchPersistentContext(join(home, "profile"), {
    channel: "chromium", env,
    args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir]
  });
  context.setDefaultTimeout(10000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const id = new URL(worker.url()).hostname;
  return {context, worker, id, env};
}

test("packaged Switchback reaches the Swift helper from setup", async t => {
  const {context, id, env} = await launch(t);
  execFileSync("sh", ["scripts/install-local.sh", id], {env});
  // Chromium looks under its user data directory, unlike installed Chrome.
  cpSync(join(env.HOME, "Library/Application Support/Google/Chrome/NativeMessagingHosts"),
    join(env.HOME, "profile/NativeMessagingHosts"), {recursive: true});
  const setup = context.pages()[0];
  await setup.goto("chrome-extension://" + id + "/setup.html");
  await setup.locator("#check").click();
  await setup.locator("#check:enabled").waitFor();
  assert.match(await setup.locator("#status").innerText(), /The macOS helper responded/);
});

test("preview, cancel, retry and share synthetic content in Chromium", async t => {
  const {context, worker} = await launch(t, true);
  const source = "https://sample.test/?id=123&utm_source=test";
  const image = "https://sample.test/pig.png";
  const text = "AirDrop 0.3.0\n许可 🐱\nEnd";
  const bytes = png();
  await context.route(/^https?:/, route => {
    const url = route.request().url();
    if (url === image) return route.fulfill({contentType: "image/png", body: bytes});
    if (url === source) return route.fulfill({contentType: "text/html",
      body: '<meta charset="utf-8"><title>Sample</title><pre>' + text + '</pre>'});
    return route.abort();
  });
  const page = context.pages()[0];
  await page.goto(source);

  // Simulate only the native port in this second, helper-free profile.
  const tab = await worker.evaluate(async () => {
    globalThis.shares = [];
    chrome.runtime.connectNative = host => {
      if (host !== "app.braveairdrop.host") throw Error("Unexpected native host");
      let reply;
      return {
        onMessage: {addListener(fn) { reply = fn; }},
        onDisconnect: {addListener() {}},
        disconnect() {},
        postMessage({version, requestId, kind, payload}) {
          shares.push({kind, payload});
          if (shares.length === 1) {
            reply({version, requestId, status: "accepted"});
            globalThis.cancelPicker = () => reply({version, requestId, status: "cancelled"});
          } else {
            reply({version, requestId, status: "completed"});
          }
        }
      };
    };
    return (await chrome.tabs.query({active: true}))[0];
  });
  // shortcut: dispatch skips browser-owned menus, keep manual menu checks until Playwright exposes them.
  const menu = (menuItemId, info = {}) => worker.evaluate(({tab, event}) => {
    chrome.contextMenus.onClicked.dispatch(event, tab);
  }, {tab, event: {menuItemId, pageUrl: source, ...info}});
  async function preview(action, info) {
    const [popup] = await Promise.all([context.waitForEvent("page"), menu(action, info)]);
    await popup.locator("#cancel").waitFor();
    return popup;
  }
  async function received(count, kind, payload) {
    await t.waitFor(async () => assert.equal(await worker.evaluate(() => shares.length), count));
    const actual = await worker.evaluate(() => shares);
    assert.deepEqual(actual.at(-1), {kind, payload});
  }

  const cancelled = await preview("clean-page");
  await cancelled.locator("#cancel").click();
  await cancelled.getByText("Cancelled.", {exact: true}).waitFor();
  assert.deepEqual(await worker.evaluate(() => shares), []);
  await cancelled.close();

  for (const count of [1, 2]) {
    const clean = await preview("clean-page");
    assert.equal(await clean.locator("#removed").innerText(), "utm_source");
    await clean.locator("#clean").click();
    await received(count, "url", {url: "https://sample.test/?id=123"});
    if (count === 1) {
      await menu("page");
      assert.match(await worker.evaluate(() => chrome.action.getTitle({})), /wait for the current request/);
      await worker.evaluate(() => cancelPicker());
    }
    await clean.close();
  }
  const signed = await preview("clean-link", {linkUrl: source + "&signature=demo"});
  assert.ok(await signed.locator("#clean").isHidden());
  await signed.locator("#original").click();
  await received(3, "url", {url: source + "&signature=demo"});
  await signed.close();

  await page.locator("pre").evaluate(el => getSelection().selectAllChildren(el));
  // Chromium flattens both line breaks in the menu event, but the DOM retains them.
  await menu("selectionWithSource", {selectionText: "AirDrop 0.3.0 许可 🐱 End", frameId: 0});
  await received(4, "selectionWithSource", {text, url: source});
  await menu("image", {srcUrl: image});
  await received(5, "png", {base64: bytes.toString("base64")});

  const second = await context.newPage();
  await second.goto(image);
  await worker.evaluate(windowId => chrome.tabs.highlight({windowId, tabs: [0, 1]}), tab.windowId);
  const list = await preview("tabs");
  assert.deepEqual(await list.locator("#entries span").allTextContents(), [source, image]);
  await list.getByText("Remove").last().click();
  await list.locator("#entries li").nth(1).waitFor({state: "detached"});
  assert.deepEqual(await list.locator("#entries span").allTextContents(), [source]);
  assert.equal(second.isClosed(), false);
  await list.locator("#share").click();
  await received(6, "tabs", {entries: [{title: "Sample", url: source}]});
});
