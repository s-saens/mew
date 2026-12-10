---
title: "Product search visibility operations"
description: "Public-site SEO/AI-citation setup conditions, rollout checks, and 14-day remeasurement plan. Separate from workspace noindex policy; splits agent build checks from operator rollout."
updated: "2026-12-09"
상위파일: "_business.md"
---

# Product search visibility operations

Scope: public product site SEO & AI citations. Separate from installed-host rules ([workspace policy](../../../docs/operations/search-discovery.md) — host `noindex`; [baseline](../research/search-discovery-baseline.md) — prior assessment).

## Public site setup

**Prerequisite**: Confirm primary public URL and source/deployment ownership first. Never generate arbitrary canonical URLs, sitemaps, or `llms.txt` for per-host workspaces.

1. **Public HTML (no login)**: Real features, install steps, source links; exclude private docs, conversations, device lists.
2. **Metadata**: Unique `title`, `description`, `canonical`, sharing tags on real public pages; structured data matches visible facts.
3. **Sitemap & robots**: Public canonical URLs only in sitemap, linked from `robots.txt`; nonexistent pages → `404`.
4. **Crawlers & `llms.txt`**: Operator sets allow policies (search, real-time retrieval, training). `llms.txt` lists verified product/install/support docs only — presence ≠ guaranteed AI citations.
5. **Search consoles**: Operator verifies ownership & submits sitemap in Google Search Console, Bing Webmaster Tools, Naver Search Advisor. Do not mark done without account/token.

- **Blog gate**: Start only with recurring real questions, original sources, reviewers, and cadence; no mass Q&A pages or schedules without search/inquiry data.

## Rollout & verification

- **Split**: Agent verifies source & runs required builds ([execution rules](../development/getting-started.md)); operator restarts servers & runs central deployment. Local pass ≠ production rollout or search gains.
- **Local evidence (`2026-10-23`)**:
  - HTTP fixture (`curl`): `robots.txt` `200` + text body; HTML `X-Robots-Tag`, `title`, `description`, `robots` tags.
  - Tests/checks: 5 checks passed (`server/search-indexing.test.ts`, `server/remote-ui.test.ts`, `server/vite-config.test.ts`), typecheck, changed-TS lint, doc description/link checks.
  - P2P limit: Checked dispatcher forwarding of host HTML metadata/headers only — did **not** verify central public deployment or crawling.
- **Post-rollout operator checks** (`HOST` = operator-managed host):

```bash
curl -sS -D - "$HOST/robots.txt"
curl -sS -I "$HOST/"
curl -sS "$HOST/" | rg '<title|name="(description|robots)"'
```

  - Installed host: expected `robots.txt` text; HTML & file responses carry `X-Robots-Tag` containing `noindex`.
  - P2P: Verify HTML metadata & forwarded headers for the same installation separately.
  - Central public site: Verify in its owning deployment that host `noindex` is not inherited.

## Remeasurement (+14 days)

- **Date**: Proposed **2026-11-06** (assuming `2026-10-23` rollout; shift to rollout + 14 days if different). No automatic schedule.
- **Status**: Impressions, clicks, citations are **unmeasured** — never log `0` or claim gains.

| Target | Baseline (post-rollout) | +14d check |
| --- | --- | --- |
| Workspace | HTML/header `noindex`, guest/login auth | Check exclusion in Search Console if available; never enter private paths into public search |
| Public SEO & Naver | 28d impressions, clicks, indexing (GSC, Bing, Search Advisor) | Compare same metrics/pages; exclude last 2~3 incomplete days |
| AI citations | 5~10 real product/install queries + cited URLs (ChatGPT search, Perplexity, Naver) | Re-check citation presence & URLs on same queries/services |
| Public content | Per-article URL, question, source, modified date, impressions/clicks | Share earning impressions/citations; flag outdated facts |
