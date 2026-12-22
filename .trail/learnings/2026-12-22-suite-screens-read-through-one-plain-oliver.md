---
title: "Suite screens read through one plain request, and the suite loads a lighter dashboard"
author: Oliver
date: 2026-12-22
branch: feat/canvix-studio
cost: { minutes: 19, tokens: 95211 }
id: l-e7d1534b
scope: repo
status: active
src: agent
touches:
  - vercel.json
  - lib/server/suite-reads.ts
  - app/api/suite/read/route.ts
  - lib/client/suite-read.ts
  - lib/client/resources.ts
  - utils/supabase/server.ts
  - utils/supabase/middleware.ts
  - app/dashboard/_data/aggregate.ts
  - components/providers/DashboardDataProvider.tsx
---

## Decided
Every Mjengo screen's first read goes through one batched GET route, not server actions. The browser runs server actions one at a time, so a screen's data used to wait behind autosaves and other screens' requests. Writes stay as server actions. The suite also skips the survivor dashboard data (reports, matches, appointments, services). When someone moves from the suite to a page that shows that data, the dashboard fills it in.

Server code runs in Frankfurt (fra1), next to the production database (AWS eu-central-1). The login check and profile read happen once per request and are shared by layouts and actions.

## Watch out
- A new screen read must be added to the read registry, not called as a server action on mount.
- The x-ss-path header comes from the request filter and only steers preloading, never access.
- Production signs logins with the old shared secret (its key list is empty), so getClaims would still call Supabase. Switching the project to asymmetric JWT signing keys would let the server check logins without a network call.

In the code: lib/server/suite-reads.ts (READS), app/api/suite/read/route.ts, lib/client/suite-read.ts, lib/client/resources.ts (R), utils/supabase/server.ts (getAuthUser, getUser wrapped in React cache), utils/supabase/middleware.ts (needsProfile, x-ss-path), app/dashboard/_data/aggregate.ts ({ light }), components/providers/DashboardDataProvider.tsx (fill-in), vercel.json regions.
