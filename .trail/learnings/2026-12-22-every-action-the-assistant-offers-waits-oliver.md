---
title: Every action the assistant offers waits for an explicit yes that restates what it understood
author: Oliver
date: 2026-12-22
branch: feat/canvix-studio
cost: { minutes: 3, tokens: 40904 }
id: l-64da9c8c
scope: repo
status: active
src: agent
touches:
  - app/actions/mjengo-ai.ts
  - app/api/mjengo/assistant/chat/route.ts
  - app/dashboard/mjengo/assistant/_components/AssistantReply.tsx
  - app/dashboard/mjengo/assistant/page.tsx
  - app/dashboard/mjengo/mail/_components/MailApp.tsx
  - lib/mjengo/ai-limits.ts
  - lib/mjengo/assistant-mail.ts
  - lib/mjengo/assistant-work.ts
  - app/actions/mjengo-mail.ts
---

## Decided
- The assistant can offer to send emails (new or a reply) and to archive, trash, mark as spam, mark as read or unread, star, unstar or unsubscribe in Mail. It never acts by itself. Each offer is a card that shows "What I understood", lists the emails it would touch (any can be left out), and only runs after two clicks: the action button, then a "Yes, <verb>" confirmation. The user asked for this explicitly.
- The model only names refs (M1, M2...). The server checks them against the inbox it showed the model and fills in the account, mailbox and uid, so the model can't target an email it wasn't shown.
- Unsubscribe (new in Mail) follows the List-Unsubscribe header. It uses the RFC 8058 one-click POST when the sender offers it, otherwise an unsubscribe email from the mailbox, otherwise it returns the sender's page for the person to open. The server only POSTs to public https hosts.

## Watch out
- Whether an action is done is kept in localStorage per offer, so a reopened chat doesn't offer it again on that device. Another device will still show the buttons, and running an action again on moved mail fails harmlessly.

In the code: lib/mjengo/assistant-work.ts (ACTION_RULES), lib/mjengo/assistant-mail.ts (fillActions, MAIL_OPS), app/actions/mjengo-mail.ts (unsubscribe), app/dashboard/mjengo/assistant/_components/AssistantReply.tsx (MailOpCard, Confirm)
