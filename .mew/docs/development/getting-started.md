---
title: "Development setup and rules"
created: 2026-09-29
updated: "2026-12-28"
description: "Repository execution rules: per-message Build/Deploy authorization, npm build, wiki description and link validation, separate launcher/server lifecycle restrictions, and required UI rules. Links isolated browser, Postgres, and CLI checks."
상위파일:
  - "../_docs.md"
  - "MOC.md"
---

[Install/usage](../../../docs/guides/getting-started-en.md) · [Contributor setup](../../../docs/development/getting-started.md) — **Mew source repo only** (not other projects in Mew).

## Execution and verification

**Current-message Build/Deploy selections are explicit user instructions** overriding saved rules; latest explicit request wins. Never rewrite saved guidance to apply a message ([ADR 0168](../decisions/0168-request-build-deploy-authorization.md)). Cross-project contract: [build guidance](../../../docs/guides/project-setup.md#build-verification); linked via `.mew/agent-context.json`.

- **Build**: `on` = `npm run build` after impl changes, fix failures, rerun (if blocked, report blocker & leave explicitly incomplete; other checks don't replace build). `off` = skip even if saved rule requires it (report skipped). No toggle = required-build default.
- **Deploy**: `on` = documented task deploy authorized after checks — verify target/creds, deploy, verify result (don't re-ask due to saved ban; never invent commands or claim availability from exit code alone; missing workflow/creds/perms = real blocker). `off` = skip unless latest explicit request directs it.
- **Lifecycle (separate explicit request always)**: toggles never authorize `mew` launcher or server start/stop/restart (`npm start`, `npm run serve`, `npm run dev`, `./mew start|stop|restart|update`, background server starts, killing servers); never chain to build/deploy.
- **Always active**: applicable tests, type checks, lint, `npm run check:docs`, target restrictions, credential protection. Docs-only changes need `npm run check:docs` only (no build).
- **Serving `dist/`**: running server serves `dist/` directly — build updates UI assets without restarting server or reloading server code. Keep dev server private.
- **Docs**: run `npm run check:docs` from root (checks wiki descriptions incl. history & local links; MOCs optional). Follow [doc rules](../README.md) & [feature rules](../features/README.md); discover via `node server/document-descriptions.ts`; new ADRs in [decisions](../decisions/_decisions.md) (imported stay in history).
- **Legacy hook**: remove Liiiiv shared hook via `git config --local --unset core.hooksPath`.
- **Browser/UI tests**: test-owned headless Chrome/Chromium via shared helper ([browser-testing.md](browser-testing.md)). `npm test` caps Node concurrency at `3` (`MEW_TEST_CONCURRENCY` override). `server/` browser tests use Node TS config (no DOM globals): use `locator.evaluate` + `element.ownerDocument`, not `document`.
- **Stale editor saves**: if a terminal edit reverts unexpectedly, recheck file and ask user to close open Mew editor or pick **Revert File**.

### Required UI rules

| Rule | Implementation |
| --- | --- |
| Compact working UI | Cut outer/decorative spacing before shrinking text or touch targets; no stacked padding or extra min-heights |
| Icon buttons for familiar actions | Established icons, translated accessible name, shared tooltip, tight padding/gaps; keep text when clarifying action/consequence |
| Purposeful copy | Label alone when sufficient; extra text only for decisions/recovery (no repeating controls or impl details) |
| App-owned choices | No native `<select>`/`<datalist>` popups even restyled; reuse/build custom control (`SelectField` in `@mew/ui` for single select) |

Contracts: [density/buttons](ui-foundations.md#design-guidelines-spacing-and-information-density), [UI copy](ui-foundations.md#ui-copy), [selection](ui-overlays.md#dropdowns-and-selection-components) (keep theme, keyboard/touch, focus, Esc/Back dismissal, viewport bounds).

### Postgres database verification

Integration tests use `MEW_DB_TEST_DATABASE_URL` only (ignore `.env`/`DATABASE_URL`; skipped if unset); create/clean temp projects & schemas. **Never pass a production DB URL.**

```bash
MEW_DB_TEST_DATABASE_URL='<격리 테스트 DB URL>' node --test server/db/databaseService.test.ts server/db/routes.test.ts server/db/rowPages.test.ts
```

### CLI release verification

Owners: [CLI distribution](cli-distribution.md) · [release procedure](../operations/cli-release.md). Isolated checks (don't touch running server/`dist/`):

```bash
npm ci --prefix apps/cli --ignore-scripts
npm run test:cli
node --test server/cli-host.test.ts server/instance-lock.test.ts server/release-runtime.test.ts server/mew-release-actions.test.ts
```

`npm run release:runtime -- --output <폴더>` packages prebuilt `dist/` + native deps for release/CI; neither replaces `npm run build` nor authorizes deploy/lifecycle ops.
