import {fitsDocument, type Batch} from "./selected-tabs.js";

const preview = document.querySelector<HTMLElement>("#preview")!;
const domain = document.querySelector("#domain")!;
const url = document.querySelector("#url")!;
const removed = document.querySelector("#removed")!;
const originalLink = document.querySelector<HTMLDetailsElement>("#original-link")!;
const originalUrl = document.querySelector("#original-url")!;
const cleanButton = document.querySelector<HTMLButtonElement>("#clean")!;
const originalButton = document.querySelector<HTMLButtonElement>("#original")!;
const cancelButton = document.querySelector<HTMLButtonElement>("#cancel")!;
const statusText = document.querySelector("#status")!;
const heading = document.querySelector("h1")!;
const tabs = document.querySelector<HTMLElement>("#tabs")!;
const permission = document.querySelector<HTMLElement>("#permission")!;
const list = document.querySelector<HTMLElement>("#list")!;
const entries = document.querySelector("#entries")!;
const skipped = document.querySelector("#skipped")!;
const allow = document.querySelector<HTMLButtonElement>("#allow")!;
const share = document.querySelector<HTMLButtonElement>("#share")!;
const expired = "Preview expired or selection changed. Open a new preview.";
const buttons = [cleanButton, originalButton, cancelButton, allow, share];
const port = chrome.runtime.connect({name: "clean-link-preview"});
let expiry: ReturnType<typeof setTimeout> | undefined;
let heartbeat: ReturnType<typeof setInterval> | undefined;

type PreviewResponse =
  | {status: "ready"; domain: string; original: string; url: string; removed: string[]; protected: boolean; expiresAt: number}
  | {status: "permission"; expiresAt: number}
  | ({status: "tabs"; expiresAt: number} & Batch)
  | {status: "busy" | "current" | "requested" | "cancelled" | "expired"};

function finish(status: string) {
  clearTimeout(expiry);
  clearInterval(heartbeat);
  domain.textContent = "";
  url.textContent = "";
  removed.textContent = "";
  originalUrl.textContent = "";
  originalLink.open = false;
  entries.replaceChildren();
  skipped.textContent = "";
  tabs.hidden = true;
  cancelButton.hidden = true;
  preview.hidden = true;
  statusText.textContent = status;
  port.disconnect();
}

function send(message: string) {
  try {
    port.postMessage(message);
  } catch {
    finish(expired);
  }
}

port.onDisconnect.addListener(() => {
  void chrome.runtime.lastError;
  finish(expired);
});

port.onMessage.addListener((result: PreviewResponse) => {
  if ("expiresAt" in result && expiry === undefined) {
    cancelButton.hidden = false;
    expiry = setTimeout(() => finish(expired), result.expiresAt - Date.now());
    // Opening a port alone does not reset the MV3 worker idle timer.
    heartbeat = setInterval(() => send("preview-current"), 20_000);
  }
  switch (result.status) {
    case "permission":
    case "tabs":
      heading.textContent = "Selected tabs";
      tabs.hidden = false;
      permission.hidden = result.status !== "permission";
      list.hidden = !permission.hidden;
      statusText.textContent = "";
      if (result.status === "permission") break;
      cancelButton.disabled = false;
      skipped.textContent = result.skipped.length ? "Skipped — " + result.skipped.join(" ") : "";
      entries.replaceChildren();
      result.entries.forEach((entry, index) => {
        const item = document.createElement("li");
        const title = document.createElement("bdi");
        const destination = document.createElement("span");
        const remove = document.createElement("button");
        title.textContent = entry.title;
        destination.textContent = entry.url;
        remove.textContent = "Remove";
        remove.addEventListener("click", () => choose("tabs-remove-" + index));
        item.append(title, destination, remove);
        entries.append(item);
      });
      share.disabled = !fitsDocument(result.entries);
      if (!result.entries.length) statusText.textContent = "No shareable tabs remain.";
      else if (share.disabled) statusText.textContent = "Remove entries to fit 32 KiB of titles and links.";
      break;
    case "ready":
      heading.textContent = "Clean link preview";
      domain.textContent = result.domain;
      url.textContent = result.url;
      removed.textContent = result.removed.join(", ") || "None";
      cleanButton.hidden = result.removed.length === 0;
      originalLink.hidden = cleanButton.hidden;
      if (!originalLink.hidden) originalUrl.textContent = result.original;
      statusText.textContent = result.protected
        ? "The link may contain a signature, access parameters or ambiguous encoding. Only the original is available."
        : "";
      preview.hidden = false;
      break;
    case "busy":
      statusText.textContent = "Wait for the current AirDrop request to finish, then try again.";
      setDisabled(false);
      break;
    case "requested":
      finish("Choose a recipient in the AirDrop picker. If it doesn’t open, check the extension badge.");
      break;
    case "cancelled":
      finish("Cancelled.");
      break;
    case "expired":
      finish(expired);
      break;
  }
});

function setDisabled(disabled: boolean) {
  for (const button of buttons) button.disabled = disabled;
  entries.querySelectorAll("button").forEach(button => button.disabled = disabled);
}

function choose(message: string) {
  setDisabled(true);
  send(message);
}

allow.addEventListener("click", async () => {
  allow.disabled = true;
  try {
    if (await chrome.permissions.request({permissions: ["tabs"]})) {
      send("tabs-load");
      return;
    }
  } catch {
    // Permission requests can also be blocked by browser policy.
  }
  finish("Tab access unavailable. You can still share a page with the toolbar button.");
});
share.addEventListener("click", () => choose("tabs-share"));
cleanButton.addEventListener("click", () => choose("preview-clean"));
originalButton.addEventListener("click", () => choose("preview-original"));
cancelButton.addEventListener("click", () => choose("preview-cancel"));
statusText.textContent = "Loading preview…";
send("preview-read");

export {};
