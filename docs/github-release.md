# GitHub Release

The workflow ships a browser extension ZIP, a CycloneDX inventory of npm build
dependencies and SHA256SUMS. The release notes link to the exact helper source.
Keep [attended AirDrop and clean Mac testing](testing.md), [store submission
and any future helper signing and notarization](publishing.md) manual.

## Before enabling releases

An administrator must separately configure the `release` environment with
the repository owner as its **only** required reviewer. Disable administrator
bypass, restrict deployment refs to main and release tags, and protect
`v*` tags against changes and deletion. Keep self-review available only if
the owner must initiate and approve the same run. No environment secrets
are needed. The workflow checks the existing reviewer rule before scheduling
the protected job and checks the run's actual owner approval before signing
or writing. Missing or ambiguous evidence stops the run.

1. Wait for Verify on the current main push, including security and macos.
   Review the version in `extension/manifest.json`. Existing releases and
   drafts are ineligible, including the already released v0.2.1.
2. After authorization, use **GitHub Release** on main with the full commit
   and matching `vX.Y.Z`. Select **Create this unused tag** only for a new
   tag. Otherwise an existing tag must resolve to that commit. Pushing a
   newly created matching tag also starts preparation.
3. Before approving, check the commit, tag, candidate artifact and SHA256SUMS
   digest in the run summary. Approval authorizes provenance attestations,
   any requested tag creation, draft uploads and publication of these bytes.
   The workflow rechecks the gate, main, CI and tag, verifies provenance,
   checks staged asset digests, publishes, then verifies the public release,
   tag and downloaded bytes.
4. On failure inspect the tag, attestations, draft and public release first.
   A failed readback can mean the release is already public. Stop and seek
   separate recovery authorization. Never move a tag or replace assets.
   Checks and publication are separate API calls, so keep refs and environment
   settings stable throughout. Use a fresh authorized run after reconciliation.

## Local checks

In a clean checkout with Node 26, run `npm ci --ignore-scripts`, `npm test`
on macOS, `sh scripts/release-assets.sh` and `node --test tests/release.test.mjs`.
The packaging step requires an unused `.build/release` output directory.
Release tests use fake API responses and downloads.

## Source checks

Checked 2026-12-23 against upstream releases and tag commits for
[checkout v7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1),
[setup-node v7.2.0](https://github.com/actions/setup-node/releases/tag/v7.2.0),
[Scorecard v2.6.0](https://github.com/ossf/scorecard-action/releases/tag/v2.6.0),
[upload-artifact v7.0.2](https://github.com/actions/upload-artifact/releases/tag/v7.0.2),
[download-artifact v8.0.2](https://github.com/actions/download-artifact/releases/tag/v8.0.2)
and [attest v4.2.2](https://github.com/actions/attest/releases/tag/v4.2.2).
The Linux archive digest comes from [Gitleaks v8.30.1](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1).
Scorecard runs on main with publication off. GitHub default CodeQL remains separate.
See GitHub's [environment rules](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments#using-environments-without-deployments),
[approval history](https://docs.github.com/en/rest/actions/workflow-runs#get-the-review-history-for-a-workflow-run)
and [release API](https://docs.github.com/en/rest/releases/releases).
