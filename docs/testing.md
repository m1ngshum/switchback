# Testing

`npm test` builds the extension and runs the installer and Swift host in a
temporary home. It covers exact origin matching, diagnostic framing, malformed
and oversized frames, UTF-16 rejection, legacy and current setup replies,
unsupported requests, install permissions, refusing to
overwrite an existing registration, retrying an interrupted uninstall and
checking the extension ZIP.
Physical AirDrop tests require a nearby receiver.

On macOS 27.2 with Brave 156.1.98.63, an isolated headless profile loaded the
MV3 extension, completed a real browser-to-helper ping, and got an `accepted`
reply for a synthetic HTTPS URL. The temporary registration was removed. The
probe did not inspect the picker or select a recipient.

## Browser tests on macOS

The Verify workflow runs these commands after `npm test` on pushes and pull requests.
After `npm ci --ignore-scripts`, run them locally with Node.js 26 and Xcode Command Line Tools.

```sh
npx --no-install playwright install --no-shell chromium
npm run test:e2e
```

The first test loads the unpacked ZIP in a disposable Chromium profile and
pings the real Swift helper through the setup page. It copies the installer’s
Chrome registration into the test profile. The second profile grants only
the test origin extra access in a temporary manifest. It routes synthetic
pages and PNG bytes locally, dispatches menu events and simulates the native
port to check previews, outgoing payloads, busy feedback, cancellation and retry.
Keep testing Brave menus, permission prompts, the macOS picker and actual
iPhone receipt manually. Neither test sends files to a device.

## Physical-device test: November 3, 2026

Unpacked 0.1.0, source commit `15c21be`, in the active Brave profile on
macOS 27.2 with Brave 156.1.98.63. The helper diagnostic passed. The user
confirmed receipt on a nearby iPhone for the successful transfers.

| Action | Result |
| --- | --- |
| Toolbar: open picker, then Cancel | Picker appeared and closed without sending. |
| Toolbar: reopen and send | iPhone received `https://example.com/`. |
| Right-click page: Share via AirDrop | iPhone received `https://example.com/`. |
| Right-click hyperlink: AirDrop Link | iPhone received the IANA link target (`https://www.iana.org/help/example-domains`), rather than the page URL. |
| Right-click selected paragraph: AirDrop Selection | **Failed.** Brave showed “AirDrop is unavailable for this item”; no picker appeared and the iPhone received nothing. |

The helper emits this error if AppKit does not provide an AirDrop service or
the service cannot handle the supplied item. The same session successfully
shared URLs, but this test did not distinguish the two native error branches.
See Apple's [item availability check](https://developer.apple.com/documentation/appkit/nssharingservice/canperform%28withitems%3A%29).

After installing the updated helper in the same profile, **AirDrop Selection
passed**. The iPhone received `AirDrop Selection.txt` and the user confirmed it
contained the exact selected Unicode text, `许可`. Commit `ae72bb3` contains
the merged fallback implementation. The original plain-text
failure above is retained as the reproduction. The local staging test checks
byte-for-byte Unicode, newline, and emoji preservation and private permissions.

Still pending: a clean-profile install, Brave
restart, simultaneous requests, missing-helper and unavailable-AirDrop
feedback, and a macOS 14 run. Image checks are listed below.

## 0.2.0 checks

On December 13, 2026 (Hong Kong), [issue #14](https://github.com/m1ngshum/switchback/issues/14)
recorded checks of `aa45b6db84c56974ab7fa91fc1a7d2a9aa6ab8b5` on macOS 27.3
with Brave 159.1.101.63. The local 0.2.0 ZIP passed integrity checks and
contained only `manifest.json`, `background.js`, `setup.html` and `setup.js`.
Its SHA-256 was `b4e11e79fdd9ee04c3fa14f31fb2ab0f5376545a9c7181b6fc1bea15243356e2`.

In a disposable headless profile, setup displayed the install command for
the running extension ID, detected a missing helper, advised updating the
0.1.0 helper from `3222a96` and confirmed the matching helper before and
after restarting Brave. Brave registered `_execute_action`. With the
registration lock held, the helper returned `BUSY` for a synthetic example.com
request. All eight Node tests at that revision, the installer checks and
the Swift staging tests passed.

A separate worker test uses a simulated helper. While a share is `accepted`,
setup reports `busy` and a second share sends no request. After `cancelled`,
setup reports `ready` and a new share reaches the helper.

### Attended checks on December 13, 2026

The tester reported iOS 27.3. The assigned shortcut opened the picker.
A second share showed a busy warning without opening another picker.
Cancel cleared the warning and retry reopened the picker. A later selection
test revealed a window running 0.1.0, so the version used for those earlier
checks remains unconfirmed.

After reloading `aa45b6d` in the regular profile, Brave reported 0.2.0.
The shortcut remained assigned, setup reached the matching helper and both
selection actions appeared in the menu.

**AirDrop Selection with Source failed to preserve a line break.** The
synthetic `<pre>` selection was `AirDrop 0.2.0\n许可 🐱`, where `\n` denotes
one LF byte. The staged UTF-8 file on the Mac contained
`AirDrop 0.2.0 许可 🐱\n\nhttp://127.0.0.1:54694/`. A space replaced the
first LF. The Unicode text, blank line and page URL were intact. Receipt
on the iPhone remains unconfirmed.

Chromium's [context-menu code](https://github.com/chromium/chromium/blob/159.0.8154.59/chrome/browser/renderer_context_menu/render_view_context_menu.cc#L3108-L3115)
can replace [line breaks](https://github.com/chromium/chromium/blob/159.0.8154.59/components/omnibox/browser/autocomplete_input.cc#L39-L43)
with spaces before passing [selectionText](https://github.com/chromium/chromium/blob/159.0.8154.59/chrome/browser/extensions/menu_manager.cc#L736-L737)
to the extension. In an offline check, the worker and Swift helper preserved
both the LF and space variants byte for byte when given each as input.

### Pending 0.2.0 device checks

- Repeat the shortcut, busy, Cancel and retry checks in a window verified
  to run 0.2.0. On an HTTPS page, check that the assigned shortcut opens
  the same picker as the toolbar button.
- With the picker open, run the setup check and verify it reports busy.
  Try a second share and verify it reports busy without opening another
  picker. Cancel the first picker, retry setup and reopen the picker.
- Confirm the iPhone receives the page URL, the clicked link target and the
  exact plain selection in separate transfers using synthetic content.

## 0.2.1 checks

The worker tests simulate the menu event and run the injected function in
an isolated JavaScript context. They cover both selection actions, frame
targeting, changed text, denied access, timeouts, busy feedback, cancellation
and the UTF-8 limit. They do not establish device receipt.

On a verified 0.2.1 build, repeat the outstanding shortcut, picker and
receipt checks above. Repeat the multiline `<pre>` test with both selection
actions on an HTTPS page and inside a same-origin HTTPS frame. Verify the
iPhone receives the exact multiline Unicode text. With source, expect one
UTF-8 file containing the selection, two LF bytes and the page or frame URL.
For a frame that denies access, expect Brave's menu text with the frame URL.
If the iPhone is missing, open Apple's instructions from the setup page.

## 0.3.0 candidate checks

1. Run `npm test`, then build and inspect the ZIP using the
   [publishing instructions](publishing.md). Repeat from a clean checkout
   of the same revision with the same toolchain and compare SHA-256 digests.
2. Use a disposable Brave profile and load the unpacked ZIP. Confirm
   the name **Switchback**, version 0.3.0 and the extension and toolbar icons.
   Check the setup and preview wordmarks in light and dark mode.
3. Repeat the outstanding [0.2.1 checks](#021-checks) on the 0.3.0 build
   with its matching helper, then run the feature checks below on synthetic
   content in Brave and on a nearby iPhone.

## Clean-link preview

- Right-click a page or hyperlink and open the corresponding clean-link
  preview. Verify the destination, URL and removed names. On a tracked
  link, share each choice with a nearby iPhone and compare the exact
  received URL against the respective candidate.
- Repeat with a signed URL containing a tracking key. Confirm the preview
  offers only the original and the received URL retains all parameters.
- Try a URL with embedded credentials. Expect feedback without a preview
  or picker. Repeat direct page and link sharing with ordinary URLs.
- Try a query with raw brackets, such as `?item[]=1&utm_medium=test`.
  Expect the toolbar to report unsupported link encoding. Repeat with
  `?item%5B%5D=1&utm_medium=test` and verify the preview preserves the
  encoded brackets in both choices.
- Cancel or close a preview and verify no picker opens. Verify the extension
  tab address, browser history and logs contain no previewed URL.

## PNG sharing

`npm test` uses synthetic PNGs, mocked worker fetches and a Swift fixture
that invokes the real delegate callbacks with a dummy sharing service.
It checks bytes, file modes and directory removal after success, failure,
cancellation and stdin EOF. No recipient or live download is involved.

Still required before acceptance on the integrated build:

1. Check setup with an older helper and then the matching helper. Use a
   controlled public HTTPS page with a supported same-origin test PNG.
   Verify the menu in Brave, one anonymous request without a referrer,
   no redirect follow-up, and no image bytes or URLs in application logs.
2. Cancel, retry and send. Confirm the iPhone opens the expected image.
   Inspect temporary cleanup on completion, cancellation, failure and
   browser disconnect. Repeat page, link and selection sharing.
3. Try private tabs, frames, cross-origin images, inaccessible URLs,
   redirects, JPEG, metadata-bearing PNG and oversized PNG. Expect
   feedback without an AirDrop picker or fallback share.

## Selected tabs

Offline tests use synthetic tab metadata, preview controls and extension
ports. The Swift fixture checks ordered HTML, escaping, validation, private
modes and cleanup on success, failure, cancellation and disconnect. It
never invokes AirDrop.

Pending checks on the integrated build in Brave and on iPhone:

1. Check setup and doctor with the previous PNG helper and the matching
   helper. Confirm only the latter advertises selected tabs.
2. Select several synthetic pages in one regular window, including a
   browser-internal page such as `brave://settings`. Leave other tabs
   unselected and another window open.
   Right-click the toolbar icon and choose **Preview Selected Tabs**.
   Deny access and verify one-click and shortcut sharing still work.
   Confirm a private window cannot start a batch.
3. Repeat and grant access. Verify selection survives opening the popup,
   the list follows tab order, and skips show reasons without page data.
   Expect the browser-internal page to be skipped and private windows to
   be excluded. Regular HTTP(S) intranet URLs can contain sensitive details
   and remain eligible. Verify the feature makes no requests to those sites.
   Change the selection during a fresh permission prompt and expect expiry.
   Check that preview addresses and application logs omit titles and URLs.
4. Remove an entry, cancel and retry. Check picker cancellation, busy
   feedback, retry and temporary file removal. Send a list containing
   Unicode, markup-like titles and query parameters to an iPhone. Verify
   one HTML file opens, preserves the reviewed order and literal titles,
   and each link is tappable and goes to the expected destination.
