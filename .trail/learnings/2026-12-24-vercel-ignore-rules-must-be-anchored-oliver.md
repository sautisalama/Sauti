---
title: "Vercel ignore rules must be anchored to the repo root, or they delete same-named folders inside the app"
author: Oliver
date: 2026-12-24
branch: feat/canvix-studio
cost: { minutes: 9, tokens: 191527 }
id: l-35932933
scope: repo
status: active
src: agent
touches:
  - components/desktop/DesktopBrowser.tsx
  - app/dashboard/layout.tsx
---

## Decided
The Electron app is kept out of Vercel uploads with a root-anchored rule. .vercelignore follows gitignore rules, so a bare folder name matches that folder at any depth.

## Tried and ruled out
Deploys kept failing after the desktop app was excluded, while a clean local build (Node 24 and 26, fresh clone, npm ci) passed. The cause only showed at the top of the Vercel build log: "Removed 12 ignored files", which listed components/desktop/DesktopBrowser.tsx. Region, maxDuration and Next version changes made along the way were not the cause.

## Watch out
A clean local build does not reproduce .vercelignore, because it only applies to Vercel uploads. When Vercel fails and local passes, read the "Removed N ignored files" list first. The npm install warnings (deprecated packages, install-scripts not covered by allowScripts) are harmless.

In the code: .vercelignore holds `/desktop/`, not `desktop/`. components/desktop/DesktopBrowser.tsx is imported by app/dashboard/layout.tsx and MjengoDock.tsx.
