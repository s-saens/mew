---
title: "All command path correction"
description: "Records the All command's sibling Mewlink path correction and the corresponding split-checkout deployment wiring."
---

The IDE command buttons now invoke the sibling Mewlink checkout. The original path correction exposed additional assumptions about Mewlink being nested inside the IDE. The follow-up relinks Mewlink’s IDE imports, frontend assets, TypeScript configuration, and browser fixture paths. See the [central deployment contract](../operations/remote-central.md#location-and-deployment-configuration).

Static checks covered shell and Node syntax, TypeScript, and IDE documentation. The build, deployment, and runtime tests were deferred at the user's request.
