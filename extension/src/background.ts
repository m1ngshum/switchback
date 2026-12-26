import {cleanLink} from "./clean-link.js";
import {maxImageBytes, validateImage} from "./image-validation.js";
import {highlighted, readingList, fitsDocument, hasSupportedAddressEncoding, type Batch, type Entry} from "./selected-tabs.js";

const host = "app.braveairdrop.host";
let busy = false;

function feedback(message: string) {
  void chrome.action.setTitle({title: message});
  void chrome.action.setBadgeText({text: "!"});
}

function clearFeedback() {
  void chrome.action.setBadgeText({text: ""});
  void chrome.action.setTitle({title: "AirDrop current page"});
}
const utf8 = new TextEncoder();
type SharePayload = {url: string} | {text: string} | {text: string; url: string};

function validateURL(candidate?: string) {
  try {
    if (!candidate || utf8.encode(candidate).length > 8192) throw Error();
    const url = new URL(candidate);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw Error();
    if (utf8.encode(url.href).length > 8192) {
      feedback("AirDrop: link too long after URL encoding");
      return;
    }
    return url;
  } catch {
    feedback("AirDrop: a valid HTTP or HTTPS link without credentials is required");
  }
}

async function readSelection(tabId: number, frameId: number, source: string, menuText: string) {
  let timeout: number | undefined;
  try {
    // The frame may have navigated. Pass digests instead of the original URL and menu text.
    const digest = async (value: string) =>
      Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(value))));
    const lookup = chrome.scripting.executeScript({
      target: {tabId, frameIds: [frameId]}, world: "ISOLATED", injectImmediately: true,
      args: [await digest(source), menuText.length, await digest(menuText)],
      func: async (url: number[], length: number, expected: number[]) => {
        const matches = async (value: string, hash: number[]) => {
          const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
          return new Uint8Array(bytes).every((byte, i) => byte === hash[i]);
        };
        const href = location.href;
        if (!crypto.subtle || !(await matches(href, url)) || href !== location.href) return null;
        const active = document.activeElement;
        if (active && (active.matches("input, textarea") ||
            ("isContentEditable" in active && active.isContentEditable))) return null;
        const text = document.getSelection()?.toString();
        if (text?.length !== length) return null;
        // Chromium replaces each of these characters with one space in selectionText.
        const normalized = text.replace(/[\n\r\t\u2028\u2029]/g, " ");
        return await matches(normalized, expected) ? text : null;
      }
    });
    const [frame] = await Promise.race([
      lookup, new Promise<[]>(resolve => { timeout = setTimeout(() => resolve([]), 1500); })
    ]);
    const text = frame?.result;
    if (frame?.frameId === frameId && typeof text === "string" &&
        text.replace(/[\n\r\t\u2028\u2029]/g, " ") === menuText) return text;
  } catch {
    // Restricted pages and inaccessible frames still support the menu text.
  } finally {
    clearTimeout(timeout);
  }
}

async function share(kind: "url" | "text" | "selectionWithSource", value?: string, source?: string,
                     tabId?: number, frameId = 0) {
  if (busy) {
    feedback("AirDrop: wait for the current request to finish");
    return;
  }
  if (!value || utf8.encode(value).length > (kind === "url" ? 8192 : 16384)) {
    feedback("AirDrop: content missing or too long");
    return;
  }
  let payload: SharePayload = {text: value};
  if (kind !== "text") {
    const candidate = kind === "url" ? value : source;
    const url = validateURL(candidate);
    if (!url) return;
    const href = url.href;
    if (kind === "selectionWithSource" && utf8.encode(value + "\n\n" + href).length > 16384) {
      feedback("AirDrop: selection and source exceed 16 KiB");
      return;
    }
    payload = kind === "url" ? {url: href} : {text: value, url: href};
  }
  busy = true;
  clearFeedback();
  if ("text" in payload && tabId !== undefined && source && /^https?:\/\//.test(source) &&
      source.length <= 8192 && value.includes(" ")) {
    const text = await readSelection(tabId, frameId, source, value);
    if (text && utf8.encode("url" in payload ? text + "\n\n" + payload.url : text).length <= 16384) {
      payload.text = text;
    }
  }
  sendShare(kind, payload);
}

async function shareImage(info: chrome.contextMenus.OnClickData) {
  if (busy) {
    feedback("AirDrop: wait for the current request to finish");
    return;
  }
  let url: URL;
  try {
    if (info.frameId || (info.frameUrl && (info.frameId !== 0 || info.frameUrl !== info.pageUrl)) ||
        !info.pageUrl || !info.srcUrl || info.srcUrl.length > 8192) throw Error();
    const page = new URL(info.pageUrl);
    url = new URL(info.srcUrl);
    const host = url.hostname;
    if (page.protocol !== "https:" || page.username || page.password || url.protocol !== "https:" ||
        url.origin !== page.origin || url.username || url.password || url.port ||
        url.href !== info.srcUrl || /[?#]/.test(url.href) || !host.includes(".") ||
        /(?:\.\d+|\.local|\.localhost|\.internal|\.)$/.test(host)) throw Error();
  } catch {
    feedback("AirDrop: choose a direct public PNG on this HTTPS page's own site");
    return;
  }

  busy = true;
  clearFeedback();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url.href, {
      credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
      cache: "no-store", signal: controller.signal
    });
    const type = response.headers.get("Content-Type")?.trim().toLowerCase();
    const length = response.headers.get("Content-Length");
    if (response.status !== 200 || response.redirected || response.url !== url.href || !response.body ||
        type !== "image/png" || (length !== null && (!/^\d+$/.test(length) || Number(length) > maxImageBytes))) {
      throw Error();
    }

    const reader = response.body.getReader();
    const buffer = new Uint8Array(maxImageBytes);
    let size = 0;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (value.length > maxImageBytes - size) throw Error();
      buffer.set(value, size);
      size += value.length;
    }
    const bytes = await validateImage(type, buffer.subarray(0, size));
    if (!bytes || controller.signal.aborted) throw Error();
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    sendShare("png", {base64: btoa(binary)});
  } catch {
    busy = false;
    feedback("AirDrop: image unavailable or unsupported. Use a simple PNG up to 80 KiB and 1024 × 1024");
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

function sendShare(kind: "url" | "text" | "selectionWithSource" | "png" | "tabs",
                   payload: SharePayload | {base64: string} | {entries: Entry[]}) {
  const requestId = crypto.randomUUID();
  let port: chrome.runtime.Port;
  try {
    port = chrome.runtime.connectNative(host);
  } catch {
    busy = false;
    feedback("AirDrop: cannot connect to the macOS helper");
    return;
  }
  // shortcut: if AppKit never calls back, release the picker after five minutes.
  const timeout = setTimeout(() => {
    close();
    feedback("AirDrop: timed out waiting for macOS");
  }, 300_000);
  function close() {
    clearTimeout(timeout);
    busy = false;
    port.disconnect();
  }
  port.onDisconnect.addListener(() => {
    clearTimeout(timeout);
    const failed = chrome.runtime.lastError;
    busy = false;
    feedback(failed ? "AirDrop: check the helper installation and extension ID" : "AirDrop: helper closed unexpectedly");
  });
  const errors: Record<string, string> = {
    AIRDROP_UNAVAILABLE: "AirDrop is unavailable for this item",
    INVALID_REQUEST: kind === "selectionWithSource" || kind === "png" || kind === "tabs"
      ? "The helper rejected this share. Install the matching helper version and retry"
      : "The helper rejected this content",
    BUSY: "Another AirDrop picker is open",
    SHARE_FAILED: "macOS could not share this item"
  };
  port.onMessage.addListener((reply: unknown) => {
    if (!reply || typeof reply !== "object") return;
    const response = reply as {version?: number; requestId?: string; status?: string; error?: {code?: string}};
    if (response.version !== 1 || response.requestId !== requestId) return;
    if (response.status === "accepted") return;
    close();
    if (response.status === "completed" || response.status === "cancelled" || response.status === "shared") {
      clearFeedback();
    } else {
      const code = response.error?.code ?? "";
      feedback("AirDrop: " + (Object.hasOwn(errors, code) ? errors[code] : "unexpected helper response"));
    }
  });
  try {
    port.postMessage({version: 1, requestId, action: "share", kind, payload});
  } catch {
    close();
    feedback("AirDrop: cannot send a request to the helper");
  }
}

const previewPage = chrome.runtime.getURL("preview.html");
const previewDuration = 120_000;
type TabSelection = {windowId: number; ids: number[]; batch?: Batch};
type PendingPreview = ({original: URL} | {selection: TabSelection}) & {
  tab: Promise<chrome.tabs.Tab | undefined>;
  expiresAt: number;
  port?: chrome.runtime.Port;
  tabId?: number;
};
let pendingPreview: PendingPreview | undefined;
let previewTimeout: ReturnType<typeof setTimeout> | undefined;
let previewSequence = 0;

// Order previews by invocation, even while a tab query or permission check is pending.
function beginPreview() {
  discardPreview();
  return ++previewSequence;
}

function discardPreview(notify = true) {
  const port = pendingPreview?.port;
  clearTimeout(previewTimeout);
  pendingPreview = undefined;
  if (notify && port) sendPreviewStatus(port, {status: "expired"});
}

function sendPreviewStatus(port: chrome.runtime.Port, reply: object) {
  try {
    port.postMessage(reply);
  } catch {
    // The preview tab can close before the reply is sent.
  }
}

function openPreview(value: string | undefined, windowId: number) {
  const original = validateURL(value);
  if (!original) return;
  if (!hasSupportedAddressEncoding(original.href, original)) {
    feedback("AirDrop: unsupported link encoding");
    return;
  }
  beginPreview();
  startPreview({original, tab: chrome.tabs.create({url: previewPage, windowId}),
    expiresAt: Date.now() + previewDuration});
}

async function openSelectedTabs(tab?: chrome.tabs.Tab) {
  if (tab?.incognito !== false || tab.id === undefined || !Number.isInteger(tab.windowId) || tab.windowId < 0) {
    feedback("AirDrop: select tabs in a regular window");
    return;
  }
  const sequence = beginPreview();
  try {
    const tabs = await highlighted(tab.windowId);
    if (sequence !== previewSequence) return;
    const ids = tabs.map(t => t.id!);
    if (!ids.includes(tab.id) || ids.length < 2 || ids.length > 20) {
      feedback("AirDrop: select 2–20 tabs together in this window");
      return;
    }
    const needsAccess = tabs.some(t => t.url === undefined || t.title === undefined) &&
      !await chrome.permissions.contains({permissions: ["tabs"]});
    if (sequence !== previewSequence) return;
    if (!busy) clearFeedback();
    // Opening a new tab in the source window would clear the selection.
    startPreview({
      selection: {windowId: tab.windowId, ids, batch: needsAccess ? undefined : readingList(tabs)},
      tab: chrome.windows.create({type: "popup", url: previewPage, incognito: false,
        width: 640, height: 680}).then(window => window?.tabs?.[0]),
      expiresAt: Date.now() + previewDuration
    });
  } catch {
    if (sequence === previewSequence) feedback("AirDrop: cannot read selected tabs");
  }
}

function startPreview(preview: PendingPreview) {
  pendingPreview = preview;
  void preview.tab.then(tab => {
    if (tab?.id === undefined) throw Error();
    preview.tabId = tab.id;
  }).catch(() => {
    if (pendingPreview !== preview) return;
    discardPreview();
    feedback("AirDrop: could not open the preview");
  });
  previewTimeout = setTimeout(() => discardPreview(), previewDuration);
}

chrome.tabs.onRemoved.addListener(tabId => {
  if (pendingPreview?.tabId === tabId) discardPreview();
});

async function batchAction(preview: PendingPreview, selection: TabSelection, message: string) {
  if (message === "tabs-load" && !selection.batch) {
    const tabs = await highlighted(selection.windowId).catch(() => []);
    if (preview !== pendingPreview || Date.now() >= preview.expiresAt || selection.batch ||
        tabs.length !== selection.ids.length || tabs.some((tab, i) => tab.id !== selection.ids[i])) {
      return {status: "expired"};
    }
    selection.batch = readingList(tabs);
  }
  const batch = selection.batch;
  if (!batch) return {status: "permission", expiresAt: preview.expiresAt};
  if (message === "tabs-share" && fitsDocument(batch.entries)) {
    if (busy) return {status: "busy"};
    discardPreview(false);
    busy = true;
    clearFeedback();
    sendShare("tabs", {entries: batch.entries});
    return {status: "requested"};
  }
  if (message.startsWith("tabs-remove-")) {
    const index = Number(message.slice("tabs-remove-".length));
    if (index < batch.entries.length) batch.entries.splice(index, 1);
  }
  return {status: "tabs", ...batch, expiresAt: preview.expiresAt};
}

function previewAction(preview: PendingPreview, message: string) {
  if (message === "preview-current") return {status: "current"};
  if (message === "preview-cancel") {
    discardPreview(false);
    return {status: "cancelled"};
  }

  if ("selection" in preview) return batchAction(preview, preview.selection, message);
  if (message.startsWith("tabs-")) return {status: "expired"};
  const original = preview.original.href;
  const clean = cleanLink(original);
  if (message === "preview-read") {
    return {status: "ready", domain: preview.original.host, original, ...clean, expiresAt: preview.expiresAt};
  }
  if (busy) return {status: "busy"};
  if (message === "preview-clean" && clean.removed.length === 0) return {status: "expired"};
  discardPreview(false);
  share("url", message === "preview-clean" ? clean.url : original);
  return {status: "requested"};
}

chrome.runtime.onConnect.addListener(port => {
  const sender = port.sender;
  if (port.name !== "clean-link-preview" || sender?.id !== chrome.runtime.id ||
      sender.url !== previewPage || sender.frameId !== 0 || sender.tab?.id === undefined) return;

  const tabId = sender.tab.id;
  let disconnected = false;
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    disconnected = true;
    if (pendingPreview?.port === port) discardPreview(false);
  });
  port.onMessage.addListener(async (message: unknown) => {
    if (typeof message !== "string") return;
    if (!["preview-read", "preview-clean", "preview-original", "preview-cancel", "preview-current",
          "tabs-load", "tabs-share"].includes(message) && !/^tabs-remove-\d+$/.test(message)) return;
    const preview = pendingPreview;
    const tab = await preview?.tab.catch(() => undefined);
    if (disconnected) return;
    if (!preview || pendingPreview !== preview || tab?.id !== tabId ||
        ("selection" in preview && sender.tab?.incognito !== false) || Date.now() >= preview.expiresAt) {
      sendPreviewStatus(port, {status: "expired"});
      return;
    }
    if (message === "preview-read" && preview.port === undefined) preview.port = port;
    if (preview.port !== port) {
      sendPreviewStatus(port, {status: "expired"});
      return;
    }
    sendPreviewStatus(port, await previewAction(preview, message));
  });
});

function checkSetup(sendResponse: (status: string) => void) {
  if (busy) {
    sendResponse("busy");
    return;
  }
  const requestId = crypto.randomUUID();
  let port: chrome.runtime.Port;
  try {
    port = chrome.runtime.connectNative(host);
  } catch {
    sendResponse("unreachable");
    return;
  }
  busy = true;
  const timeout = setTimeout(() => finish("timeout"), 5000);
  function finish(status: string, disconnected = false) {
    clearTimeout(timeout);
    busy = false;
    if (!disconnected) port.disconnect();
    clearFeedback();
    sendResponse(status);
  }
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    finish("unreachable", true);
  });
  port.onMessage.addListener((reply: unknown) => {
    if (!reply || typeof reply !== "object") return;
    const response = reply as {version?: number; requestId?: string; status?: string; capabilities?: unknown};
    if (response.version === 1 && response.requestId === requestId && response.status === "ready") {
      const capabilities = response.capabilities;
      const supportsSource = Array.isArray(capabilities) && capabilities.includes("selectionWithSource");
      finish(!supportsSource ? "legacy" : !capabilities.includes("png") ? "no-png" :
        capabilities.includes("tabs") ? "ready" : "no-tabs");
    }
  });
  try {
    port.postMessage({version: 1, requestId, action: "ping"});
  } catch {
    finish("unreachable");
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message !== "check-setup" || sender.url !== chrome.runtime.getURL("setup.html")) return;
  checkSetup(sendResponse);
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({id: "page", title: "Share via AirDrop", contexts: ["page"]});
  chrome.contextMenus.create({id: "clean-page", title: "Preview Clean Page Link", contexts: ["page"]});
  chrome.contextMenus.create({id: "clean-link", title: "Preview Clean Link", contexts: ["link"]});
  chrome.contextMenus.create({id: "image", title: "AirDrop Public PNG (up to 80 KiB)", contexts: ["image"]});
  chrome.contextMenus.create({id: "link", title: "AirDrop Link", contexts: ["link"]});
  chrome.contextMenus.create({id: "selection", title: "AirDrop Selection", contexts: ["selection"]});
  chrome.contextMenus.create({id: "selectionWithSource", title: "AirDrop Selection with Source", contexts: ["selection"]});
  chrome.contextMenus.create({id: "tabs", title: "Preview Selected Tabs", contexts: ["action"]});
  chrome.contextMenus.create({id: "setup", title: "Check AirDrop setup", contexts: ["action"]});
});
chrome.action.onClicked.addListener(tab => share("url", tab.url));
chrome.contextMenus.onClicked.addListener((info, tab) => {
  switch (info.menuItemId) {
    case "page": share("url", info.pageUrl); break;
    case "image":
      if (tab?.incognito !== false) {
        feedback("AirDrop: PNG sharing requires a regular tab");
        return;
      }
      return shareImage(info);
    case "link": share("url", info.linkUrl); break;
    case "clean-page":
    case "clean-link":
      if (tab?.incognito !== false) {
        feedback("AirDrop: open the clean-link preview from a regular browser tab");
        break;
      }
      openPreview(info.menuItemId === "clean-page" ? info.pageUrl : info.linkUrl, tab.windowId);
      break;
    case "selection":
    case "selectionWithSource": {
      const source = info.frameId || info.frameUrl ? info.frameUrl : info.pageUrl;
      const canRead = !info.editable && !(info.frameUrl && info.frameId === undefined);
      return share(info.menuItemId === "selection" ? "text" : "selectionWithSource",
        info.selectionText, source, canRead ? tab?.id : undefined, info.frameId);
    }
    case "tabs": return openSelectedTabs(tab);
    case "setup": void chrome.runtime.openOptionsPage(); break;
  }
});
