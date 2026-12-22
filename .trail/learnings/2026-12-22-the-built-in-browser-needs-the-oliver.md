---
title: The built-in browser needs the desktop app; the website alone cannot keep other sites signed in
author: Oliver
date: 2026-12-22
branch: feat/canvix-studio
cost: { minutes: 23, tokens: 110862 }
id: l-e3094645
scope: repo
status: active
src: agent
touches:
  - WARP.md
  - docs/NOTIFICATIONS_AND_EMAILS.md
  - scripts/e2e/authenticated.mjs
  - scripts/e2e/uat/07-content.mjs
  - vercel.json
  - desktop/package.json
  - desktop/tsconfig.json
  - desktop/src/store.ts
  - desktop/src/cookies.ts
---

## Decided
The suite's built-in browser (like T3 Code's) lives in an Electron desktop app, not in the website. The user chose this over a web-only panel. In a normal browser, Google, LinkedIn, banks and most sign-in pages refuse to load inside another site's page, and their cookies are blocked or kept separate there, so a web panel cannot keep people signed in. The website only draws the panel (tabs, address bar). Each page is a native Chromium view that the desktop app lays over the panel's empty area. The website is unchanged outside the desktop app.

Logins persist because the suite and every tab share one session saved on disk. Session-only cookies get a 400-day expiry as they are set, and cookies are written to disk 2 seconds after any change.

## Tried and ruled out
Relying on Chromium to save cookies when the app quits: a forced close or crash lost fresh logins, because Chromium only writes cookies about every 30 seconds or on a clean quit.

## Watch out
- sautisalama.org redirects to www.sautisalama.org. The app treats both as the suite. Comparing exact origins broke every call from the panel.
- Suite dialogs and menus sit under the native page. The panel hides the page while one overlaps it.
- npm's install-script guard skips Electron's binary download. Run Electron's install script by hand after npm install.
- The suite window must be allowed to visit sign-in hosts (Google, Supabase, Microsoft, ...) or connecting accounts breaks. Other outside links followed in the suite open in a tab instead.

In the code: desktop/src/main.ts (SIGN_IN_HOSTS, sameSite, fromSuite IPC check), desktop/src/tabs.ts (WebContentsView per tab, tabs.json), desktop/src/cookies.ts, components/desktop/DesktopBrowser.tsx (mounted in app/dashboard/layout.tsx; Browser item in MjengoDock), `node node_modules/electron/install.js`.
