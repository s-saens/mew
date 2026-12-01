---
id: "mew-remote"
parent: null
title: "Project app tabs and provider sign-in"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-01"
status_hash: "fa171a4c0dd4125f3b1ab4b9b1719541e1dfad7e8c2588d363eaf72c977f2e9f"
files: []
commits: []
description: "Groups the running project app preview and provider sign-in features, with links to their protocol and usage guides."
상위파일: "../_features.md"
---

## Requirements

- Open local project apps and provider approval pages in browser tabs on the viewing device.

- Select the work scope and related implementation in the child features.
- Check each detailed contract even when changing multiple child features.

### Child features

- [Project app tabs and provider sign-in](server-browser-login-and-popups.md)

### Detailed contracts

- [App tabs and sign-in](../../../../docs/guides/browser.md)

<!-- mew:implementation:start -->
## Implementation details

- Groups the currently available child features into one work area.
- Each child feature links to the basis for its implementation and limitations.

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Review child feature boundaries and omissions.
  - Parent status does not automatically approve child statuses.

<!-- mew:validation:end -->
