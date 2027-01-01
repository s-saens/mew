---
title: "0311 — Organize Skills and MCP management by next action"
description: "Removes MCP groups, scope tabs, and the Cloudflare helper from the interface. Lists connections by what they need, starts adding from a service list, and uses one 'Use in' choice for skills and connections."
created: "2027-01-01"
status: accepted
partiallySupersedes:
  - 0141-grouped-mcp-management.md
---

## Context

The MCP window showed the storage model: groups, a common/project scope selector, switches that meant something different in each scope, and a separate Cloudflare helper. The owner could not tell what a group was or how to connect a service. Sign-in asked for a callback URL without saying when one is needed.

## Decision

- List connections under **Connection needed**, **In use**, and **Not in use**. A connection that needs work shows its next step as a text button.
- Start **Add connection** with a service list. Choosing a service registers it and starts connecting. Address, command, and JSON entry follow for services outside the list.
- Replace the scope selector, detail switch, and inheritance reset with one **Use in** choice for both skills and connections: all projects, this project only, all except this project, or off.
- Remove groups and Cloudflare consolidation from the interface. Saved groups, their API, and their effect on usage remain.
- Turning on a connection behind a closed group opens that group in the same scope and turns off the members that were ineffective. The switch then does what it shows, and no other connection turns on.
- Explain the callback address at the moment it is needed. It is expanded when Mew is opened from another device, because the provider's loopback redirect cannot reach the host from there.

## Alternatives

- **Rename or explain groups.** Most installations have a few connections, so bulk switching does not justify another concept.
- **Delete saved groups.** Ignoring a closed group could silently turn connections on.
- **Ungroup a connection when it is turned on.** Group membership is shared, so this could turn the connection on in other projects.

## Consequences

Custom groups can no longer be created or edited in the interface. Opening a closed group replaces the saved choices of its inactive members with off in that scope. Changing **Use in** may save a common and a project value in sequence; if the second save fails, the window shows the state saved so far and the error.
