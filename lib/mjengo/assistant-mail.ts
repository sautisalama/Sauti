import "server-only";
import { getMessageDetails, listAccounts, listMessages, type MessageRow } from "@/app/actions/mjengo-mail";
import { sortMessage } from "@/lib/mail/sort";

/** A message the assistant was shown, by the short reference it uses in its answer (M1, M2, ...). */
export interface MailRef { accountId: string; account: string; mailbox: string; uid: number; from: string; address: string; subject: string; date: string | null; unread: boolean; messageId: string | null; /** Sent by a mailing list (can be unsubscribed from). */ bulk: boolean }

/** A card the assistant returns about one email, once filled in with where that email lives. */
export interface MailCard extends Partial<MailRef> { ref: string; summary?: string; actions?: string[]; links?: { label?: string; url: string }[]; due?: string | null; priority?: "high" | "normal" | "low" }

const MAIL_WORDS = /\b(e-?mails?|mails?|inbox|unread|messages?|replied|reply|respond|wrote|sent me|action (points?|items?)|follow[- ]?ups?|newsletters?|invoices?|receipts?|attachments?|links? (in|from)|archive\w*|unsubscribe\w*|spam|junk|trash|star\w*|mark\w* (as |them |it )?(un)?read|clean ?up|declutter)\b/i;

/** True when a question is about the person's email, so the inbox is read for it. */
export function asksAboutMail(text: string, history: { role: string; content: string }[] = []): boolean {
	if (MAIL_WORDS.test(text)) return true;
	// A follow-up ("and the second one?") to a turn that used the inbox keeps using it.
	const lastAnswer = [...history].reverse().find((m) => m.role === "assistant");
	return !!lastAnswer && (lastAnswer.content.includes("```mail") || lastAnswer.content.includes('"type":"mail"') || lastAnswer.content.includes('"replyRef"'));
}

const STOP = new Set("the a an and or of to in on for from with my me i is are was were what which who any all about have has did do does this that these those email emails mail mails inbox message messages show list tell give find please can you there their them it its be by at as".split(" "));
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9@.'-]+/).filter((w) => w.length > 2 && !STOP.has(w));
const timeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]).catch(() => null);
const htmlText = (html: string) => html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

/** The links in an email that a person could act on (tracking pixels, unsubscribe and social links left out). */
function linksOf(html: string | null, text: string): { label: string; url: string }[] {
	const out = new Map<string, string>();
	const skip = /unsubscribe|optout|opt-out|manage.?preferences|facebook\.com|twitter\.com|x\.com\/|instagram\.com|linkedin\.com\/(company|in)\/|youtube\.com\/(channel|@)|\.(png|jpe?g|gif)(\?|$)|track|pixel|beacon|mailto:/i;
	if (html) {
		const re = /<a\b[^>]*href=["'](https?:[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
		let m: RegExpExecArray | null;
		while ((m = re.exec(html)) && out.size < 8) {
			const url = m[1].replace(/&amp;/g, "&");
			if (skip.test(url)) continue;
			const label = htmlText(m[2]).slice(0, 80);
			if (!out.has(url)) out.set(url, label || new URL(url).hostname);
		}
	}
	for (const u of text.match(/https?:\/\/[^\s<>()"']+/g) ?? []) {
		if (out.size >= 8) break;
		if (!skip.test(u) && !out.has(u)) out.set(u, new URL(u).hostname);
	}
	return [...out].map(([url, label]) => ({ label, url }));
}

/**
 * What the assistant reads to answer a question about email: the latest messages in every mailbox this person has
 * connected (sender, subject, date, unread), and the full text and links of the ones that best match the question.
 * Only the asker's own mailboxes are read; each step gives up quietly when a mail server is slow.
 */
export async function mailContext(question: string, { inboxSize = 60, bodies = 10 } = {}): Promise<{ prompt: string; refs: Record<string, MailRef> }> {
	const accounts = await listAccounts();
	if (!accounts.ok) return { prompt: "This person does not have access to Mail in the suite, so you cannot read their email. Say so if they ask.", refs: {} };
	if (accounts.data.length === 0) return { prompt: "The person has not connected a mailbox to Sauti yet. If they ask about their email, tell them to add one in Mail first.", refs: {} };

	const rows: { acc: (typeof accounts.data)[number]; m: MessageRow }[] = [];
	const failed: string[] = [];
	await Promise.all(accounts.data.slice(0, 5).map(async (acc) => {
		// Like the Mail app: a cold connection to the mail server can be slow, and a dropped one is tried once more.
		let why = "";
		for (let attempt = 0; attempt < 2; attempt++) {
			const r = await timeout(listMessages(acc.id, "INBOX", {}, 0, inboxSize), 20_000);
			if (r?.ok) {
				for (const m of r.data.items) if (m && m.from) rows.push({ acc, m });
				return;
			}
			why = r ? r.error : "the mail server took too long to answer";
			if (!r || /renewed|rejected the sign-in|Reconnect/i.test(why)) break; // a timeout or a sign-in problem: retrying will not help in time
		}
		console.error("[assistant] could not read", acc.email, why);
		failed.push(`${acc.email}: ${why.replace(/\.$/, "").slice(0, 160)}`);
	}));
	if (!rows.length) return { prompt: `None of the person's mailboxes could be read just now. Tell them which ones and the reason, in plain words, and suggest opening Mail to reconnect if the reason is about signing in, or trying again in a moment otherwise:\n${failed.map((f) => `- ${f}`).join("\n")}`, refs: {} };
	rows.sort((a, b) => String(b.m.date ?? "").localeCompare(String(a.m.date ?? "")));

	const refs: Record<string, MailRef> = {};
	rows.forEach(({ acc, m }, i) => {
		refs[`M${i + 1}`] = { accountId: acc.id, account: acc.label || acc.email, mailbox: m.mailbox, uid: m.uid, from: m.from.name || m.from.address, address: m.from.address, subject: m.subject || "(no subject)", date: m.date, unread: !m.seen, messageId: m.messageId, bulk: !!m.bulk };
	});

	// The messages worth reading in full: those that match the question's words, then unread mail from people, then the newest.
	const terms = words(question);
	const score = (m: MessageRow, i: number) => {
		const hay = `${m.subject} ${m.from.name} ${m.from.address}`.toLowerCase();
		const hits = terms.filter((t) => hay.includes(t)).length;
		return hits * 10 + (!m.seen ? 3 : 0) + (sortMessage(m).kind === "person" ? 2 : 0) - i * 0.05;
	};
	const chosen = rows.map((r, i) => ({ ...r, ref: `M${i + 1}`, s: score(r.m, i) })).sort((a, b) => b.s - a.s).slice(0, bodies);

	const detail = new Map<string, { text: string; links: { label: string; url: string }[] }>();
	const byAccount = new Map<string, typeof chosen>();
	for (const c of chosen) byAccount.set(c.acc.id, [...(byAccount.get(c.acc.id) ?? []), c]);
	await Promise.all([...byAccount].map(async ([accId, list]) => {
		const r = await timeout(getMessageDetails(accId, "INBOX", list.map((c) => c.m.uid)), 15_000);
		if (!r?.ok) return;
		try {
		for (const d of r.data) {
			const c = list.find((x) => x.m.uid === d.uid);
			if (!c) continue;
			const body = (d.text?.trim() || htmlText(d.html ?? "")).replace(/\n{3,}/g, "\n\n");
			detail.set(c.ref, { text: body.slice(0, 1800), links: linksOf(d.html, d.text ?? "") });
		}
		} catch (e) { console.error("[assistant] could not read message text", e); }
	}));

	const list = Object.entries(refs).map(([k, r]) => `${k} | ${r.date?.slice(0, 16).replace("T", " ") ?? "no date"} | ${r.unread ? "UNREAD" : "read"}${r.bulk ? " | LIST" : ""} | ${r.account} | from ${r.from} <${r.address}> | ${r.subject}`).join("\n");
	const full = chosen.filter((c) => detail.has(c.ref)).map((c) => {
		const d = detail.get(c.ref)!;
		return `### ${c.ref}: ${refs[c.ref].subject}\nFrom ${refs[c.ref].from} <${refs[c.ref].address}>, ${refs[c.ref].date ?? ""}\n${d.text}${d.links.length ? `\nLinks:\n${d.links.map((l) => `- ${l.label}: ${l.url}`).join("\n")}` : ""}`;
	}).join("\n\n");

	const prompt = [
		`You can read this person's email. Today is ${new Date().toISOString().slice(0, 10)}. Below are the latest ${rows.length} messages across their ${accounts.data.length} connected mailbox(es), newest first, each with a reference (M1, M2, ...), and then the full text of the ones that best match the question. ${failed.length ? `These mailboxes could not be read just now, so say so if it matters: ${failed.join("; ")}. ` : ""}Answer only from these emails, and say plainly when something is not in them. Never invent an email, a sender, a date or a link.`,
		"When the answer is about particular emails, first write a short plain answer, then add one fenced block that starts with ```mail and holds a JSON array, one object per email, most important first, at most 8:",
		'```mail\n[{"ref":"M3","summary":"One sentence on what it says","actions":["What the person needs to do, as a short instruction"],"links":[{"label":"What the link is","url":"https://..."}],"due":"2026-12-24 or null","priority":"high | normal | low"}]\n```',
		"Use only refs and links that appear below. Leave actions or links empty when there are none. Do not repeat the block's contents as a list in the text.",
		`Inbox:\n${list}`,
		full ? `Full text:\n\n${full}` : "",
	].filter(Boolean).join("\n\n");
	return { prompt, refs };
}

/** Swaps the refs in an answer's ```mail block for the emails they point at, so the cards can open them later. */
export function fillMailCards(answer: string, refs: Record<string, MailRef>): string {
	return answer.replace(/```mail\s*\n([\s\S]*?)```/g, (whole, json: string) => {
		try {
			const cards = JSON.parse(json) as MailCard[];
			if (!Array.isArray(cards)) return whole;
			const filled = cards.filter((c) => c && typeof c.ref === "string" && refs[c.ref]).slice(0, 8).map((c) => ({
				...refs[c.ref],
				ref: c.ref,
				summary: typeof c.summary === "string" ? c.summary : undefined,
				actions: Array.isArray(c.actions) ? c.actions.filter((a) => typeof a === "string").slice(0, 6) : [],
				links: Array.isArray(c.links) ? c.links.filter((l) => l && typeof l.url === "string" && /^https?:\/\//.test(l.url)).slice(0, 6) : [],
				due: typeof c.due === "string" && c.due !== "null" ? c.due : null,
				priority: c.priority === "high" || c.priority === "low" ? c.priority : "normal",
			}));
			return filled.length ? "```mail\n" + JSON.stringify(filled) + "\n```" : "";
		} catch {
			return whole;
		}
	});
}

/** An email the assistant drafted for the person to send, once tied to the email it answers (if any). */
export interface ActionDraft { type: "email"; why?: string; understood?: string; to: string[]; subject: string; body: string; accountId?: string; inReplyTo?: string | null; replyRef?: string }

/** Something to do to emails in Mail, waiting for the person to say yes. */
export const MAIL_OPS = ["archive", "trash", "spam", "read", "unread", "star", "unstar", "unsubscribe"] as const;
export type MailOp = (typeof MAIL_OPS)[number];
export interface MailOpAction { type: "mail"; op: MailOp; understood?: string; items: (Pick<MailRef, "accountId" | "mailbox" | "uid" | "from" | "subject"> & { ref: string })[] }

/**
 * Checks the actions in an answer's ```action blocks: drafts are tied to the email they answer, and mail actions
 * (archive, unsubscribe, ...) keep only emails the assistant was really shown, with where each one lives.
 */
export function fillActions(answer: string, refs: Record<string, MailRef>): string {
	return answer.replace(/```action\s*\n([\s\S]*?)```/g, (whole, json: string) => {
		try {
			const list = JSON.parse(json) as Record<string, unknown>[];
			if (!Array.isArray(list)) return whole;
			const ok = (e: unknown): e is string => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
			const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
			const out: (ActionDraft | MailOpAction)[] = [];
			for (const d of list.slice(0, 5)) {
				if (!d || typeof d !== "object") continue;
				if (d.type === "mail" && MAIL_OPS.includes(d.op as MailOp)) {
					const items = (Array.isArray(d.refs) ? d.refs : []).filter((r): r is string => typeof r === "string" && !!refs[r]).slice(0, 50)
						.map((r) => ({ ref: r, accountId: refs[r].accountId, mailbox: refs[r].mailbox, uid: refs[r].uid, from: refs[r].from, subject: refs[r].subject }));
					if (items.length) out.push({ type: "mail", op: d.op as MailOp, understood: text(d.understood), items });
				} else if (typeof d.body === "string") {
					const r = typeof d.replyTo === "string" ? refs[d.replyTo] : undefined;
					const to = (Array.isArray(d.to) ? d.to : []).filter(ok).slice(0, 10);
					out.push({
						type: "email",
						why: text(d.why),
						understood: text(d.understood),
						to: to.length ? to : r ? [r.address] : [],
						subject: typeof d.subject === "string" ? d.subject : r ? `Re: ${r.subject}` : "",
						body: d.body,
						...(r ? { accountId: r.accountId, inReplyTo: r.messageId, replyRef: d.replyTo as string } : {}),
					});
				}
			}
			return out.length ? "```action\n" + JSON.stringify(out) + "\n```" : "";
		} catch {
			return whole;
		}
	});
}
