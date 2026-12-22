---
title: "Suite pages are slow because of server distance and repeated login checks, not the desktop shell"
author: Oliver
date: 2026-12-22
branch: feat/canvix-studio
cost: { minutes: 2, tokens: 19982 }
id: l-7ca38292
scope: repo
status: active
src: agent
touches:
  - app/dashboard/layout.tsx
  - app/dashboard/mjengo/_components/MjengoDock.tsx
  - components/desktop/DesktopBrowser.tsx
  - desktop/.gitignore
  - desktop/README.md
  - desktop/build/icon.png
  - desktop/package-lock.json
  - desktop/package.json
  - desktop/src/cookies.ts
  - desktop/src/main.ts
---

## Decided
Speed work comes before any Rust (Tauri) desktop rewrite. Tauri would only shrink the installer (about 5-15 MB against Electron's ~100 MB) and memory use. Sections load from the server, so the shell does not change their speed.

## Watch out
- Live requests enter Vercel in Cape Town and run in Washington (x-vercel-id cpt1::iad1). The sign-in page takes ~1 s to start arriving, and the cached home page came back uncached at 1.3 s.
- One suite page makes ~10-14 database round trips in a row. The login is checked with Supabase's auth server about 4 times, the profile is read 3-4 times, and the survivor dashboard data loads on every suite page.
- Sections fetch their data only after the page has loaded, and no suite section has a loading screen.
- Planned order: run functions in Supabase's region, verify the login locally with getClaims and once per request, scope the dashboard data, fetch on the server with loading screens, run calls in parallel. Measure signed in before and after.

In the code: proxy.ts -> utils/supabase/middleware.ts (auth.getUser on every request), app/dashboard/layout.tsx (getUser + fetchDashboardData in app/dashboard/_data/aggregate.ts), lib/access/super-admin.ts getActor, EntityWorkspace load() after mount; vercel.json has no "regions".
