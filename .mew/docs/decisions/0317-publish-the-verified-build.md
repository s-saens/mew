---
title: "Publish the build that was verified"
description: "Releases build once in a dispatched run on main, wait for approval, then create the tag, GitHub release, and container image from the same files. Drops the container layer cache and keeps iOS and Windows ARM64 checks outside the release gate."
created: "2027-01-02"
updated: "2027-01-02"
status: accepted
applicationStatus: "Implemented with local tests and workflow linting on 2027-01-02. Not yet run on GitHub. The cli-release environment must allow main before the first dispatched release."
extends:
  - 0219-windows-native-cli-preview.md
  - 0231-unified-release-and-self-update-architecture.md
---

# Publish the build that was verified

## Context

Releasing v0.1.19 took 65 minutes, 57 of them in GitHub Actions:

- A run on `main` checked every platform before the tag, so that a failure would not waste a version. The tag then rebuilt everything, which took another 13 minutes before publication could start.
- The container job kept running for 8 minutes 28 seconds after the image was public, to store its layer cache.
- The tag waited about 11 minutes for iOS and Windows ARM64 fixes, although the release contains neither.

## Decision

1. **Build once.** Dispatching `cli-release.yml` on `main` with `publish` enabled builds and checks every platform. After approval in the `cli-release` environment, the same run creates the tag at its own commit, publishes the release, and pushes the image. A run without `publish` only checks. A version whose tag points to another commit stops the run before the builds.
2. **Keep the tag trigger as a fallback.** Pushing `v<version>` by hand still rebuilds and publishes. Tags created by the run use `GITHUB_TOKEN`, which does not start another workflow.
3. **Store no container layers.** `OCI_REVISION` is declared before the first image layer, so each commit invalidates all of them. In v0.1.19 the ARM64 base layers were rebuilt although the preceding run had cached them. Container layers also took about 8 GB of the repository's 10 GB cache allowance, which the npm caches share.
4. **Check iOS and Windows ARM64 on pushes to `main`** that touch their sources. Their results do not hold up a release.

## Alternatives

- **Find an earlier run's artifacts from the tag run:** needs a lookup by commit and an expiry rule. One run already holds the files it verified.
- **Move the revision below the base layers and keep the cache:** would save the ARM64 package installation, about 90 seconds, but would still upload the application layers, which change in every release.
- **Gate releases on iOS:** the app ships separately, so a simulator failure would delay unrelated server fixes.

## Consequences

- Without failures, a release should take about 20 minutes from dispatch to the public image. This is an estimate from the v0.1.19 job times.
- The environment must allow `main` as well as `v*` tags. Its required reviewer still approves each publication.
- A fix needs a new commit and a full new run.
- `GITHUB_TOKEN` cannot create a tag at a commit whose workflow files differ from the current `main`. Do not push workflow changes while a release awaits approval.
- iOS simulator tests cover the native app only. Changes to the web side of the bridge (`src/runtime/native-*`) still need a check in the app before release.

The [release procedure](../operations/cli-release.md#automated-releases) owns the current steps.
