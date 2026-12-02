---
title: "0233 — Store project document attachments with portable links"
description: "Places new project Markdown attachments in the root assets folder and records how project file moves preserve document-relative links."
created: "2026-12-02"
updated: "2026-12-02"
status: "accepted"
---

## Context

An image pasted into a document used to produce a link to Mew's asset API containing the original workspace path. Copying the project to another computer preserved the Markdown but left other editors unable to locate the image.

## Decision

Keep new project document attachments in the project's `assets/` folder. Write the path relative to the document into its Markdown. The open workspace supplies the project root for a Documents tab, including when its configured folder is nested. Mew repairs relative links when a document, attachment, or containing directory moves within the project. The [editor attachment contract](../features/document-code-media-editing/links-file-references-and-attachments.md) defines storage and compatibility.

This supersedes the editor storage location in [ADR 0055](0055-project-temp-attachments.md). Agent conversation storage and legacy attachment reads continue under that decision. Document uploads retain the independent Git staging policy established in [ADR 0159](0159-temporary-attachment-git-boundary.md).

## Alternatives and consequences

Per-document asset directories would multiply folders and complicate sharing an image across several documents. A leading slash would depend on each renderer's interpretation of the project root. Document-relative paths let readers open an ordinary checkout with the assets included. Moves through other applications can require a manual link edit.
