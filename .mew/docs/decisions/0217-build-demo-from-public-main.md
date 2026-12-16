---
title: "Build the demo from public main"
description: "Replaces the permanently pinned demo catalog with a public main revision selected per build. Preserves lazy loading, content validation, and a verifiable deployment revision."
created: "2026-11-26"
updated: "2026-11-26"
status: accepted
---

# Build the demo from public main


A permanently pinned catalog made production builds depend on a historical Git object. When the public repository no longer served that object, the demo build blocked Mew.run deployment.

Resolve public `main` once per Vite build or development session and generate the catalog, initial copy, and static bodies from that commit. Include the selected revision in the deployable artifacts. Keep the checked-in catalog and initial copy for tests.

Updating a permanent pin requires a separate maintenance step and leaves future builds dependent on historical object retention. Using the local working tree could publish edits that had never been shared publicly. Fetching public `main` requires network access at build time and gives every build a traceable public source. Lazy loading and body verification continue to follow the [demo contract](../development/demo.md).

## Decision notes

Updates the snapshot selection in [ADR 0027](0027-demo-lazy-repository.md).
