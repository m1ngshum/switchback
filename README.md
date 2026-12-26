# Switchback

**Share directly between nearby devices.**

Switchback pairs a Brave extension with a macOS helper to share pages, links,
selected tabs, text and small public PNGs via AirDrop. It is experimental and
uses no account, backend or telemetry.

This independent project is not affiliated with Apple or Brave. AirDrop and
macOS are trademarks of Apple Inc. Brave is a trademark of Brave Software, Inc.

## Local installation

Upgrading from Local Share Bridge? Switchback keeps the same native host ID.
Reload the extension from the same directory and verify its ID and shortcuts.

Requires Brave, macOS 14+, Xcode Command Line Tools (`xcode-select --install`)
and Node.js 26 LTS. Apple Silicon is the initial target.

1. Run `npm ci --ignore-scripts && npm run build`.
2. Open `brave://extensions`, enable Developer mode and choose **Load unpacked**.
   Select the project's `dist` directory.
3. Copy its displayed extension ID. Run
   `scripts/install-local.sh <extension-id>`, then `scripts/doctor.sh`.
4. Pin the extension. On an HTTP or HTTPS page, click its toolbar button or
   choose **Share via AirDrop** from the page context menu. The link and text
   context menus share the clicked link or selected text respectively. If macOS
   rejects plain text, the selection arrives as `AirDrop Selection.txt`. Choose
   the recipient in the macOS interface. If the badge shows **!**, hover over
   the toolbar icon to see the error.

To try the **0.3.0 development candidate**, rebuild in the same directory and
reload the unpacked extension in `brave://extensions`. Check that Brave shows
version 0.3.0. If upgrading from 0.2.0, review the `scripting` permission
introduced in 0.2.1. Selected tabs use optional tab access when Brave needs
it to read the selection.

**Reload the extension before reinstalling the helper.** Older extensions can
show an unexpected-response warning when the new helper reports completion.
Closing the AirDrop picker does not confirm delivery. Check the receiving device.

Reinstall the helper from this checkout for PNG and selected-tab sharing.
Close any open picker, run `scripts/uninstall-local.sh`, then repeat step 3
with the extension ID shown in Brave. A 0.2.1 helper still supports page,
link and text sharing, including the URL confirmed in a clean-link preview.

To review a link before sharing, right-click a page and choose **Preview
Clean Page Link**, or right-click a link and choose **Preview Clean Link**.
The preview shows the destination, resulting URL and any removed tracking
keys. Choose **AirDrop clean link**, **AirDrop original link** or **Cancel**.
When a link appears signed or there is nothing to remove, the preview offers
the original. If the preview cannot use the link’s encoding, the toolbar
shows an error. The toolbar button still shares the current page directly.
If the helper reports another picker is open after you confirm, close that
picker and reopen the preview to retry.

To check the helper, right-click the toolbar icon, choose **Check AirDrop
setup**, then click the check button. The setup page shows the install command
for this browser's extension ID and includes help if your iPhone is missing
from the picker. A successful check confirms the helper responded.

Assign a shortcut for Switchback in **Keyboard shortcuts** in your
browser's Extensions settings (`brave://extensions/shortcuts` in Brave). The
shortcut shares the current page just like the toolbar button.

Choose **AirDrop Selection with Source** to send one UTF-8 text file containing
the selection, a blank line and the source HTTP(S) URL. For a selection within
a frame, the source is the frame URL. The combined contents are limited to
16 KiB. This action needs the 0.2.0 helper, so uninstall and reinstall the
helper when updating from 0.1.0. The setup check flags a connected helper
that cannot confirm support for sharing with source.

Brave can replace line breaks and tabs with spaces in its context menu.
When you choose either selection action, the extension tries to restore those
characters from the matching selection in the clicked frame. Editable
fields, restricted frames and pages without Web Crypto use Brave's menu
text, so some formatting may be lost.

## Share selected tabs

In one regular window, Command-click tabs to select 2–20 together. Right-click
the extension’s toolbar icon and choose **Preview Selected Tabs**. A separate
window keeps the selection intact. If prompted, leave the tabs selected
and choose **Allow tab access** to read their titles and URLs. This optional
permission covers all tabs and can persist. Declining leaves the toolbar
button and shortcut available for sharing the current page.

Review the snapshot in tab order. Skips are explained by tab position.
Choose **Remove** to omit an entry without closing its tab. **Cancel** or
close the preview to discard it. **AirDrop reading list** offers one
`AirDrop Reading List.html` file in the macOS picker. Check the extension
badge for errors. Opening and tapping the links on iPhone still needs
[device verification](docs/testing.md#selected-tabs).

Only HTTP(S) addresses without embedded credentials are eligible. Titles
are limited to 512 UTF-8 bytes and URLs to 8 KiB each. Remove entries if
the remaining titles and URLs exceed 32 KiB together. Links retain queries
and fragments. Check for sensitive content before sending.
See [privacy](docs/privacy.md).

## Share a small public PNG

In a regular tab, right-click an image on the main page and choose
**AirDrop Public PNG (up to 80 KiB)**. Only use this for public content.
The extension requests the image again without credentials or a referrer.
The site sees that request and can return a different image. No new
permissions are required. See [privacy](docs/privacy.md).

- Use a direct HTTPS image on the page’s own origin, on the default port.
  Frames, IP addresses, query strings on images, fragments, redirects and
  sign-in are unsupported. Browser access restrictions can also block a share.
- The server must return `image/png`. The limit is 80 KiB and 1024 × 1024 pixels.
  Only non-interlaced 8-bit RGB or RGBA PNGs with one image data chunk and
  no extra chunks work. Many PNGs contain metadata and will be declined.
- The helper stages `AirDrop Image.png` privately. Check the toolbar for
  errors. No URL or other item is sent as a fallback. iPhone receipt still
  needs [device testing](docs/testing.md#png-sharing).

## Removal and testing

To uninstall, close any picker, run `scripts/uninstall-local.sh`, and remove the
extension in Brave. To change the ID or update the local helper, uninstall and
reinstall the helper. The installer refuses to overwrite existing files.

Run `npm test` on macOS for the TypeScript build, package checks, isolated
install/uninstall and native protocol checks. Read the [test plan](docs/testing.md) before relying on
AirDrop, the [architecture and trust model](docs/architecture.md) for design
details, and the [publishing plan](docs/publishing.md) for distribution.

## Contact

For general enquiries, contact [hello@m1ngshum.com](mailto:hello@m1ngshum.com).
