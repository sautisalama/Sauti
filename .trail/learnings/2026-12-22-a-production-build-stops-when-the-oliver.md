---
title: "A production build stops when the installed Next.js has a known vulnerability, so deploys fail until it is upgraded"
author: Oliver
date: 2026-12-22
branch: feat/canvix-studio
cost: { minutes: 53, tokens: 59201 }
id: l-bba19a65
scope: repo
status: active
src: agent
touches:
  - package-lock.json
  - package.json
  - vercel.json
  - app/api/mjengo/assistant/chat/route.ts
  - lib/mjengo/assistant-mail.ts
  - ".vercelignore"
  - tsconfig.json
  - ".github/workflows/push-to-external-repo.yml"
---

## Decided
- Next.js 16.4 checks npm's security advisories at the end of `next build`. If the installed version is affected, it exits with SecurityFatalError after every page has compiled. On 2026-12-22, seven moderate advisories (up to 16.4.4) stopped every deploy. Next was upgraded to 16.4.6, the newest patch in the same minor, along with eslint-config-next.
- To see what Vercel sees, clone the committed code (git clone file:///.../Sauti into the scratchpad), run npm ci, then npm run build. A local build in the working folder can hide problems, because the uncommitted Canvix packages are installed there.

## Tried and ruled out
- The Vercel CLI on this machine is logged in to the whrd-hub-ke team and can't read the oliversolomons-projects/sauti-pwa logs. The deploy goes Sauti → GitHub action → OliverSolomon/sauti-pwa → Vercel, and only that mirror's commit status shows the result.
- Taking out maxDuration 120 and the fra1 region pin did not fix the deploy failure. They were guesses, made before the build was reproduced.

## Watch out
- tsconfig must exclude desktop/. Its Electron imports only resolve where desktop/node_modules is installed.

In the code: package.json (next ^16.4.6), tsconfig.json exclude, .github/workflows/push-to-external-repo.yml
