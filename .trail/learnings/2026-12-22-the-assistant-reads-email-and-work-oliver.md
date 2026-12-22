---
title: "The assistant reads email and work as context for each turn, and drafts emails only the person can send"
author: Oliver
date: 2026-12-22
branch: feat/canvix-studio
cost: { minutes: 9, tokens: 211618 }
id: l-8f8275b7
scope: repo
status: active
src: agent
touches:
  - app/api/suite/read/route.ts
  - app/dashboard/_data/aggregate.ts
  - app/dashboard/layout.tsx
  - app/dashboard/mjengo/_components/DocumentsPanel.tsx
  - app/dashboard/mjengo/_components/EntityExtras.tsx
  - app/dashboard/mjengo/_components/EntityWorkspace.tsx
  - app/dashboard/mjengo/_components/People.tsx
  - app/dashboard/mjengo/_components/PostThis.tsx
  - app/dashboard/mjengo/contacts/page.tsx
  - components/meet/MeetHome.tsx
---

## Decided
- The team assistant answers questions about email, tasks, deadlines and organisations by reading the asker's own data into the prompt for that turn, not through model tool calls. The shared OpenRouter model, OpenAI keys and the ChatGPT sign-in all handle plain prompts, but their tool calling is not reliable.
- Rich answers are fenced JSON blocks in the reply: ```mail (email cards) and ```action (email drafts). When the answer finishes, the server replaces the model's short refs (M1, M2...) with real account, mailbox, uid and Message-ID, sends a {t:"replace"} event, and saves the filled text. Old chats then render the same way.
- The assistant never sends email itself. A draft card sends only when the person presses Send, which uses the normal sendMail action with their own mailbox and permissions.
- Two accounts (oliverwai9na@gmail.com, oliver@sautisalama.org) are never capped on the team key: no free-token limit, 6000 output tokens, and images allowed. More can be added with MJENGO_AI_UNCAPPED.

## Watch out
- total_tokens counts the prompt, so the email and work context (~5-8k tokens) uses up the 500-token free allowance in one turn for capped users. They need their own key for email questions.
- Reading the inbox talks to IMAP. Each mailbox has a 15s timeout (20s for message bodies), and maxDuration was raised to 120.

In the code: lib/mjengo/assistant-mail.ts, lib/mjengo/assistant-work.ts (ACTION_RULES), lib/mjengo/ai-limits.ts, app/api/mjengo/assistant/chat/route.ts, app/dashboard/mjengo/assistant/_components/AssistantReply.tsx
