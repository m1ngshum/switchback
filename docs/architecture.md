# Architecture and trust model

The MV3 worker handles the toolbar action and context-menu commands. The
configurable browser shortcut invokes the toolbar action. It uses
`activeTab`, `contextMenus`, `scripting` and `nativeMessaging`. There are no
persistent host grants, automatically injected scripts, external message
handlers or background polling.

Only the image action makes a network request. The module worker uses
the browser’s clicked `srcUrl` in a regular top-level tab. It requires
the page’s HTTPS origin on port 443 and a dotted hostname, rejecting IP
literals, local suffixes such as `.local`, credentials, image queries and
fragments. A hostname can still resolve to a private network. There is no
host grant request or fallback when access fails.

The worker [fetches](https://fetch.spec.whatwg.org/) with credentials
omitted, no referrer, no cache and redirects disabled. It aborts after
10 seconds, rejects declared oversize bodies and stops on a stream chunk
that would exceed 80 KiB. The browser may buffer more before the worker
aborts. It requires status 200, the same URL and `image/png`.

Both sides enforce the [PNG](https://www.w3.org/TR/png-3/) subset in the
[README](../README.md#share-a-small-public-png), checking CRCs, zlib data,
row lengths and filters. The 1024-pixel per-axis bound limits pixel samples
to 4 MiB. The worker uses [DecompressionStream](https://compression.spec.whatwg.org/)
and the helper uses macOS [zlib](https://www.zlib.net/manual.html).
Protocol 1 kind `png` takes only `payload.base64` (up to 109228 characters
plus JSON framing within 128 KiB). The helper picks the filename inside
a new mode 0700 directory, sets mode 0600 and uses the existing delegate
and disconnect cleanup.

For a noneditable selection whose menu text contains spaces, the worker uses
[temporary tab access](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)
to [run one isolated function](https://developer.chrome.com/docs/extensions/reference/api/scripting)
in the clicked HTTP(S) frame. It passes SHA-256 digests of the URL and menu
text plus the text length. The function checks the URL before reading
`document.getSelection()`. It returns text only if replacing each LF, CR,
tab, line separator or paragraph separator with one space matches the menu
digest. The worker independently checks the frame ID, normalized text and
UTF-8 limit. It keeps the share busy during lookup and uses the menu text
on denial, mismatch, unavailable Web Crypto or a 1.5-second timeout. Late
results are ignored. This cannot recover whitespace Brave trimmed from
the ends of a selection.

The worker sends one request over a Chrome native messaging port. A Swift
executable uses AppKit's public `NSSharingService.Name.sendViaAirDrop` on the
main thread. Holding a port
keeps the native process alive for the delegate's terminal reply, unlike a
one-response call. Browser disconnect terminates the helper. The extension closes the port if
macOS has not reported an outcome within five minutes. A nonblocking
advisory lock on the registration prevents simultaneous picker attempts.

The optional clean-link action opens a fixed internal preview page with a
two-minute in-memory candidate. The worker binds the choice to the created
tab and the document port that read the candidate. Cancel, tab close, expiration,
a replacement preview or a worker restart invalidates the candidate. Only
confirmation calls the existing share command. The cleaner removes a short
list of known tracking keys while preserving retained query fields and
fragments verbatim. It leaves recognizable signed and ambiguous queries alone.

Chrome MV3 [Tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs),
[Runtime](https://developer.chrome.com/docs/extensions/reference/api/runtime)
and [Context Menus](https://developer.chrome.com/docs/extensions/reference/api/contextMenus)
references were checked on 2026-12-13. The preview uses the existing extension
permissions. The preview page sends a periodic message while the decision is
pending, following Chrome’s [extension service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).
Signed URL markers include those documented by
[AWS](https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html),
[Google Cloud](https://cloud.google.com/storage/docs/access-control/signed-urls)
and [Azure](https://learn.microsoft.com/en-us/rest/api/storageservices/create-service-sas).

### Selected tabs

The toolbar context menu queries highlighted tabs by invoking window ID.
A regular popup preserves the selection and uses the same single-use preview
port, expiry and cancellation rules as clean links. If metadata is missing
and `tabs` is absent, the preview button requests it. After approval, the
worker repeats the scoped query and requires the same IDs in the same order.
Once displayed, the snapshot is fixed. The preview sends removal indices
and commands, never replacement URLs. Denial disconnects the preview.

Protocol 1 kind `tabs` accepts only `payload.entries`, an ordered array of
1–20 exact `{title, url}` pairs after skips and removals. Both sides bound
each title to 512 UTF-8 bytes, each HTTP(S) URL to 8192 ASCII bytes and
their sum to 32768 bytes. The worker skips unsupported URL encodings.
The helper independently checks the fields and URLs, escapes text and
attribute values and writes a fixed HTML template with full, linked addresses.
Even doubling each URL and escaping every byte to six bytes bounds the file
below 400 KiB including markup. It uses the PNG staging modes and cleanup.

Checked on 2026-12-15 against the Chrome MV3
[Tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs),
[Permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions),
[Windows](https://developer.chrome.com/docs/extensions/reference/api/windows) and
[Context Menus](https://developer.chrome.com/docs/extensions/reference/api/contextMenus)
references and the [HTML Living Standard](https://html.spec.whatwg.org/multipage/links.html).
The existing action menu avoids relying on the newer
[Chrome 150 tab-strip context](https://developer.chrome.com/docs/extensions/whats-new).
[Brave 1.101.63](https://brave.com/latest/) lists Chromium 159.0.8154.59,
whose [popup creation code](https://github.com/chromium/chromium/blob/159.0.8154.59/chrome/browser/extensions/api/tabs/windows_api.cc#L983-L985)
returns populated tabs. Browser verification remains pending.

### Native helper

This is the single-process M0 candidate. AppKit's ability to present the picker
reliably from a browser-launched process is an acceptance gate. If it fails on
a real Mac, reproduce and document the failure before adding a companion app
and authenticated local IPC.

Protocol 1 uses a four-byte little-endian length and UTF-8 JSON. The request has
a UUID, a `share` action, kind and a matching payload. A URL or plain selection
uses one payload field. `selectionWithSource` uses separate text and URL
fields and always stages one UTF-8 file. Its 16 KiB limit includes the URL and
two LF bytes. The setup page sends a diagnostic `ping` through the worker and
confirms a correlated `ready` reply. Its optional `capabilities` list advertises
`selectionWithSource`, `png` and `tabs`. A legacy reply still confirms connectivity. A ping
opens no macOS UI. The host rejects oversized frames, non-UTF-8 JSON, unsupported
schemes, credential-bearing URLs and all caller-supplied file requests. If
AppKit rejects plain text, the helper supplies a generated UTF-8 text file from
a private temporary directory. It removes the directory on completion, failure,
cancellation or orderly disconnect. Limits are 128 KiB
framed input, 8 KiB per URL and 16 KiB per text selection, measured in UTF-8
bytes. The port first gets `accepted` when the host is about to invoke AppKit.
The helper reports `completed` for AppKit’s `didShareItems` callback. On
macOS 27.4, AirDrop invoked this callback after the user clicked Cancel.
The extension treats legacy `shared` replies the same way. Neither confirms
delivery. An explicit user cancellation error still returns `cancelled`,
and other delegate failures return `SHARE_FAILED`. No payload is written
to logs or included in errors.

Switchback retains the native host ID `app.braveairdrop.host` so existing
registrations and older helpers remain compatible. The installer registers
the same exact extension origin in the per-user Brave and Chrome native host
directories. [Current Brave source](https://github.com/brave/brave-core/blob/master/app/brave_main_delegate.cc)
uses Chrome’s location on macOS; the Brave registration covers builds using
their own data directory. Both point at the same helper. The helper checks the
caller argument against the registration beside its executable. This protects the browser
boundary and does not authenticate other processes running as the same macOS
user: they can invoke the executable with a forged argument or modify that
user's installation. The helper has no elevated permissions and never
downloads content or reads user-supplied file paths.
