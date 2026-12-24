---
title: Vercel skips the type check because its build machine runs out of memory; GitHub checks types before deploying
author: Oliver
date: 2026-12-24
branch: feat/canvix-studio
cost: { minutes: 3, tokens: 10908 }
id: l-f6e2c10e
scope: repo
status: active
src: agent
touches:
  - app/api/mjengo/assistant/chat/route.ts
  - lib/mjengo/assistant-mail.ts
  - ".vercelignore"
  - next.config.mjs
  - ".github/workflows/push-to-external-repo.yml"
---

## Decided
The type check does not run inside the Vercel build. It runs in the GitHub workflow that mirrors main to the deploy repo, before the push, so a type error still stops the deploy.

## Tried and ruled out
Retrying the deploy. The build sits close to Vercel's 8 GB limit: one build of a commit passed and the next was killed (SIGKILL, "Out of Memory" in the build system report) at "Running TypeScript", right after "Compiled successfully". The build script's `set NODE_OPTIONS=... &&` is Windows syntax and does nothing on Vercel's Linux.

## Watch out
A Vercel failure about 7 minutes in with no error text is this OOM. The mirror step must exclude node_modules and .next, now that the workflow installs packages before publishing.

In the code: next.config.mjs `typescript.ignoreBuildErrors: !!process.env.VERCEL`; .github/workflows/push-to-external-repo.yml runs `npm ci --ignore-scripts`, `npx next typegen && npx tsc --noEmit`, then publishes with `exclude_assets: '.github,node_modules,.next'`.
