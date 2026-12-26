# Publishing plan

The 0.3.0 development candidate includes clean-link previews, selected tabs,
PNG sharing and the Switchback artwork. For the existing 0.1.0 draft, use the
[0.1.0 packaging instructions and source](https://github.com/m1ngshum/switchback/blob/3222a96fda7a6bed1c575166a27498ba84cac9b8/docs/publishing.md).
Check the version in the archived manifest against the intended submission.

1. Review the [release checklist](release-review.md) and pass the
   remaining [physical device checks](testing.md) before submission.
2. From the repository root, build a fresh extension ZIP and checksum.
   Use an isolated checkout if Brave loads `dist` from another checkout.

   ```sh
   npm ci --ignore-scripts && npm run package &&
   unzip -t .build/switchback.zip &&
   unzip -Z1 .build/switchback.zip &&
   unzip -p .build/switchback.zip manifest.json &&
   (cd .build && shasum -a 256 -c switchback.zip.sha256)
   ```

   Expect 15 files at the archive root, including the manifest, four PNG
   icons and the two SVG wordmarks. The helper, source files, master artwork
   and branding preview stay outside the ZIP. Use `branding/icon-128.png`
   for the listing icon and capture screenshots from the reviewed build.

3. In the [Chrome Web Store Developer Dashboard](https://developer.chrome.com/docs/webstore/publish),
   locate the existing **Local Share Bridge** draft by extension ID
   `blbeidgcnkmmlcmgafgpgoaaabnnokga`. Verify the listing name and ID before submission.
   Prepare the icon, screenshot, public [privacy policy](privacy.md), permission
   justifications, and reviewer instructions before requesting public review.
4. Give reviewers a public link to the exact reviewed helper source revision
   and the [setup and test steps](release-review.md#reviewer-setup).
   Test that source against the actual store ID and packaged extension on a
   clean Mac with Gatekeeper enabled.

The Chrome Web Store installs the browser extension. Users build and register
the macOS helper separately with Xcode Command Line Tools. Public distribution
is the planned visibility.

## Terms and submission checks

The candidate name is **Switchback**. Use AirDrop and Brave only to
describe the feature and browser compatibility, and use original icons and
artwork. Avoid marks in the store title, installer name and release branding.
[Apple's trademark guidelines](https://www.apple.com/legal/intellectual-property/guidelinesfor3rdparties.html)
restrict use in product names; the [Brave Terms of Use](https://brave.com/terms-of-use/)
do not grant rights to Brave's marks. Use the attribution and independent-project
notice in the README. Check the final name and artwork before submitting.

The helper uses the documented [AppKit sharing service](https://developer.apple.com/documentation/appkit/nssharingservice),
lets the user select a recipient, and ships no Apple or Brave binaries. No
published restriction on this API use was identified in the
[Apple Developer Program terms](https://developer.apple.com/support/terms/apple-developer-program-license-agreement/).
Review the applicable signing agreement if a later release distributes binaries.

For the [Chrome Web Store policies](https://developer.chrome.com/docs/webstore/program-policies/policies)
and [developer agreement](https://developer.chrome.com/docs/webstore/program-policies/terms):

- Describe one purpose: user-initiated sharing of pages, links, selected tabs, text and small PNGs through
  the macOS AirDrop feature. Disclose the separate macOS helper and system
  requirements prominently before installation; do not download or install it
  automatically. Include optional tab access, required permissions, data use, the image request, temporary files,
  and the public privacy-policy URL in the store submission.
- Provide the exact helper source revision, installation and removal steps, and
  a test procedure. Check the store ID with the packaged extension in Brave on
  macOS. Verify each additional browser before claiming compatibility.
- Use the [Distribution tab](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)
  to set public visibility and the [Test instructions tab](https://developer.chrome.com/docs/webstore/publish)
  to explain how reviewers can build and test the helper.

If a prebuilt helper is distributed in a later release, sign it with Developer
ID Application, sign any distributed installer package with Developer ID
Installer, and [notarize and staple the package](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution).
Use a per-user setup step for native messaging registrations and test
installation, update, and removal with Gatekeeper enabled.
