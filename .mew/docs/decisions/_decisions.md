---
title: "Decisions"
description: "Defines ADR numbering, frontmatter fields, links between decisions, and how to preserve superseded decisions and migrated records."
created: "2026-10-14"
updated: "2026-12-16"
---

# Mew decision records

Record Mew's technical choices, shared contracts, and changes to existing decisions in this folder. The first decision is [0001 — Independent project](0001-independent-project.md). Assign new numbers after the last number in this folder and use the `번호-주제.md` format. Find relevant decisions through the description list; separate MOC registration is not required.

## ADR frontmatter

Record metadata once in the opening YAML block. Start the body with the context or decision.

- Use `created` for the record date. Add `decided` when the decision took place on a different date. Keep historical dates when reformatting records.
- Use a lowercase `status` such as `accepted`, `adopted`, `approved`, `withdrawn`, `partially-superseded`, or `superseded`. Preserve the recorded distinction and leave unknown values unset.
- Use `applicationStatus` for implementation, verification, and deployment facts as of the record date. Adoption alone says nothing about deployment.
- List participants in `decisionMakers`. Explain their roles and the scope of later changes in the body, under `## Decision notes` if needed.
- List related ADRs by relative Markdown path. Use `supersedes`, `partiallySupersedes`, or `extends` for earlier decisions and `supersededBy`, `partiallySupersededBy`, or `extendedBy` for later ones. Use `follows`, `followedBy`, or `related` when the record states only sequence or association. Keep clickable links with the explanation. [Historical ADR 0208](../history/decisions/0208-mewlink-approved-login-identities.md) illustrates a partial replacement and a later extension.

## Decision content

Include the background, decision, alternatives, rationale, and impact. When changing an existing decision, specify the scope being superseded and add a link to the subsequent decision in the earlier record. Update specific current feature and operations contracts in their owning documents rather than duplicating them in ADRs.

Records with earlier numbers migrated from Liiiiv are preserved in [Decision history](../history/decisions/README.md). Their original text and subsequent decisions serve as rationale; do not apply the workspace policies from that time as current Mew rules. Updating external originals or registering centrally is not required.
