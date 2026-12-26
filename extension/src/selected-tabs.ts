export type Entry = {title: string; url: string};
export type Batch = {entries: Entry[]; skipped: string[]};

export async function highlighted(windowId: number) {
  const tabs = await chrome.tabs.query({windowId, highlighted: true});
  return tabs.filter(tab => tab.windowId === windowId && tab.highlighted && tab.incognito === false &&
    tab.id !== undefined && tab.id >= 0).sort((a, b) => a.index - b.index);
}

export function hasSupportedAddressEncoding(value: string, url: URL) {
  // Foundation rejects raw brackets outside the host and extra fragment markers.
  return value === url.href && !/[\[\]]|#.*#/.test(value.slice(url.origin.length)) &&
    !/[^\x21-\x7e]|%(?![\da-f]{2})|[\\^\x60{|}]/i.test(value);
}

export function readingList(tabs: chrome.tabs.Tab[]): Batch {
  const entries: Entry[] = [];
  const skipped: string[] = [];
  const utf8 = new TextEncoder();
  for (const tab of tabs) {
    const skip = (reason: string) => skipped.push(`Tab ${tab.index + 1}: ${reason}`);
    const url = tab.url;
    const title = tab.title?.trim() || "Untitled";
    if (!url) skip("Address unavailable.");
    else if (!/^https?:\/\//.test(url)) skip("Only HTTP and HTTPS pages are supported.");
    else if (url.length > 8192) skip("Address exceeds 8 KiB.");
    else if (utf8.encode(title).length > 512) skip("Title exceeds 512 bytes.");
    else {
      try {
        const parsed = new URL(url);
        if (parsed.username || parsed.password) skip("Address contains credentials.");
        else if (!hasSupportedAddressEncoding(url, parsed)) {
          skip("Unsupported address encoding.");
        } else entries.push({title, url});
      } catch {
        skip("Invalid address.");
      }
    }
  }
  return {entries, skipped};
}

export function fitsDocument(entries: Entry[]) {
  const utf8 = new TextEncoder();
  return entries.length > 0 && entries.reduce((size, entry) =>
    size + utf8.encode(entry.title).length + entry.url.length, 0) <= 32768;
}
