# Switchback privacy

When you explicitly share a page, link or selection, the extension reads the current
page URL, clicked link URL or selected text and passes it to a local macOS
helper. The helper gives it to Apple's AirDrop service so you can choose a
recipient. The recipient you select receives the item through AirDrop. Shared
URLs and text can contain private information, including query parameters.

**Preview Selected Tabs** queries only highlighted tabs in the invoking
regular window. When titles or addresses are unavailable, **Allow tab
access** requests the optional `tabs` permission. Brave may describe this
as access to browsing history. It can expose titles and URLs across windows
and future sessions, even after cancellation. The extension does not query
history or monitor browsing. Remove the extension to clear its permissions.

Private windows are excluded. Browser-internal pages such as `brave://settings`
are skipped. HTTP(S) intranet links in regular windows can still appear.
Review them for sensitive titles, hostnames, paths and parameters.

The two-minute preview holds a snapshot in memory. It shows skipped tab
positions and reasons without copying their titles or addresses into the
list. No pages are fetched. Only confirmation sends the remaining titles
and full addresses to the local helper. They can contain private details
or access tokens. The helper writes one private temporary HTML file and
removes its directory on completion, cancellation, failure or orderly
disconnect. A forced exit can leave it behind. The recipient keeps a copy
and following links contacts the sites.

**AirDrop Public PNG** makes one new request to the selected image’s
HTTPS address, even if you later cancel the picker. The site can see your
IP address, the requested path and browser request headers. The extension
omits credentials and the referrer, bypasses the HTTP cache and rejects
redirects. A path can still contain a secret, a site may be private to your
network, and the returned image can differ from the one on screen. Choose
only public images you trust.

For a supported image, the helper receives the PNG bytes without the URL
and creates a private temporary file. It removes the staging directory on
success, cancellation, failure or orderly browser disconnect. A crash or
forced termination can leave the file behind.

Brave may replace line breaks and tabs with spaces in the context menu.
The extension uses temporary tab access to check the selected text in the
clicked frame only when you choose a selection action. It skips
editable fields. The check uses local fingerprints of the source URL and
menu text to verify a match before returning text from the frame. If the
check fails or times out, the helper receives Brave's menu text.

If you choose **AirDrop Selection with Source**, the helper writes the text
and its source URL to one private temporary UTF-8 file. **Check AirDrop
setup** sends a diagnostic message to the local helper without page content
or recipient information.

The optional clean-link preview shows the destination, resulting URL and
removed tracking key names in a private extension tab. Its address contains
no page or link data. The candidate lives in browser memory and expires after
two minutes. This preview is available from regular browser tabs. Only your
confirmed choice goes to the helper.

If macOS does not accept plain text, the helper writes the selection to a
private temporary UTF-8 file for the transfer and removes it when the request
ends normally. A forced termination may leave the file in the macOS temporary
directory. The extension and helper do not send content to our servers, use
analytics or advertising, or access browser cookies or download history.
The local native host registration stores the extension ID and helper path.
macOS and the recipient handle the resulting AirDrop transfer.

Our use of information received from Google APIs adheres to the Chrome Web
Store User Data Policy, including the Limited Use requirements.
