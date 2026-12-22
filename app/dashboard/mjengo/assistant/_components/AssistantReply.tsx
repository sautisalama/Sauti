"use client";

import Link from "next/link";
import { formatDistanceToNowStrict, parseISO } from "date-fns";
import { CalendarClock, Check, CircleDot, Copy, ExternalLink, Loader2, Mail, Pencil, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { unwrap } from "@/lib/action-result";
import { listAccounts, sendMail, type AccountView } from "@/app/actions/mjengo-mail";
import { useToast } from "@/hooks/use-toast";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { Markdown } from "../../_components/Markdown";

interface Card {
	ref: string;
	accountId?: string;
	account?: string;
	mailbox?: string;
	uid?: number;
	from?: string;
	address?: string;
	subject?: string;
	date?: string | null;
	unread?: boolean;
	summary?: string;
	actions?: string[];
	links?: { label?: string; url: string }[];
	due?: string | null;
	priority?: "high" | "normal" | "low";
}

interface Draft { type: "email"; why?: string; to: string[]; subject: string; body: string; accountId?: string; inReplyTo?: string | null }

type Part = { kind: "text"; text: string } | { kind: "cards"; cards: Card[] } | { kind: "drafts"; drafts: Draft[] } | { kind: "loading"; what: "mail" | "action" };

/** An answer's text, with each finished ```mail block turned into cards (and one still being written shown as a loader). */
function split(text: string): Part[] {
	const parts: Part[] = [];
	const re = /```(mail|action)\s*\n([\s\S]*?)```/g;
	let last = 0;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		if (m.index > last) parts.push({ kind: "text", text: text.slice(last, m.index) });
		try {
			const list = JSON.parse(m[2]);
			if (Array.isArray(list) && list.length) parts.push(m[1] === "mail" ? { kind: "cards", cards: list as Card[] } : { kind: "drafts", drafts: (list as Draft[]).filter((d) => d && typeof d.body === "string") });
		} catch { /* a block that is not JSON is left out */ }
		last = m.index + m[0].length;
	}
	const rest = text.slice(last);
	const open = /```(mail|action)/.exec(rest);
	if (open) {
		if (open.index > 0) parts.push({ kind: "text", text: rest.slice(0, open.index) });
		parts.push({ kind: "loading", what: open[1] as "mail" | "action" });
	} else if (rest.trim()) parts.push({ kind: "text", text: rest });
	return parts;
}

const ago = (d?: string | null) => { try { return d ? `${formatDistanceToNowStrict(parseISO(d))} ago` : ""; } catch { return ""; } };
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };

/** An assistant answer: Markdown, with emails it talks about shown as cards. */
export function AssistantReply({ text }: { text: string }) {
	if (!text.includes("```mail") && !text.includes("```action")) return <Markdown text={text} />;
	return (
		<>
			{split(text).map((p, i) =>
				p.kind === "text" ? <Markdown key={i} text={p.text} /> : p.kind === "cards" ? <MailCards key={i} cards={p.cards} /> : p.kind === "drafts" ? <div key={i} className="my-4 grid gap-2.5">{p.drafts.map((d, k) => <DraftCard key={k} draft={d} />)}</div> : (
					<p key={i} className="my-3 flex items-center gap-2 text-sm text-[#787774]"><Loader2 className="h-4 w-4 animate-spin" /> {p.what === "mail" ? "Laying out the emails" : "Writing a draft"}</p>
				),
			)}
		</>
	);
}

function MailCards({ cards }: { cards: Card[] }) {
	const [copied, setCopied] = useState(false);
	const actions = cards.flatMap((c) => (c.actions ?? []).map((a) => `- ${a} (${c.from ?? "email"}: ${c.subject ?? ""})`));
	return (
		<div className="my-4">
			<div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[#9b9a97]">
				<Mail className="h-3.5 w-3.5" /> {cards.length} {cards.length === 1 ? "email" : "emails"}
				<span className="flex-1" />
				{actions.length > 0 && (
					<button type="button" onClick={() => { navigator.clipboard?.writeText(actions.join("\n")).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => undefined); }} className="flex items-center gap-1 rounded-md px-1.5 py-0.5 normal-case tracking-normal text-[#787774] hover:bg-black/5">
						{copied ? <Check className="h-3.5 w-3.5 text-sauti-teal" /> : <Copy className="h-3.5 w-3.5" />} {copied ? "Copied" : "Copy action points"}
					</button>
				)}
			</div>
			<div className="grid gap-2.5">
				{cards.map((c) => {
					const href = c.accountId && c.uid ? `/dashboard/mjengo/mail?account=${c.accountId}&box=${encodeURIComponent(c.mailbox ?? "INBOX")}&uid=${c.uid}` : null;
					return (
						<article key={c.ref} className={cn("rounded-2xl border bg-white p-4 text-sm leading-6 shadow-[0_1px_3px_rgba(0,0,0,0.04)]", c.priority === "high" ? "border-amber-300" : "border-black/10")}>
							<header className="flex items-start gap-3">
								<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sauti-teal-light text-sm font-semibold uppercase text-sauti-teal">{(c.from ?? "?").trim().charAt(0)}</span>
								<div className="min-w-0 flex-1">
									<p className="flex flex-wrap items-center gap-x-2 text-[13px] text-[#787774]">
										<span className="truncate font-medium text-[#37352f]">{c.from}</span>
										{c.account && <span className="truncate">{c.account}</span>}
										{c.date && <span>{ago(c.date)}</span>}
										{c.unread && <span className="rounded-full bg-sauti-teal px-1.5 text-[10px] font-semibold uppercase leading-4 text-white">Unread</span>}
										{c.priority === "high" && <span className="rounded-full bg-amber-100 px-1.5 text-[10px] font-semibold uppercase leading-4 text-amber-800">Important</span>}
									</p>
									<p className="truncate text-[15px] font-semibold text-[#37352f]">{c.subject}</p>
								</div>
								{href && <Link href={href} className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-sauti-teal hover:bg-sauti-teal-light">Open <ExternalLink className="h-3 w-3" /></Link>}
							</header>
							{c.summary && <p className="mt-2 text-[#37352f]">{c.summary}</p>}
							{(c.actions?.length ?? 0) > 0 && (
								<ul className="mt-2 space-y-1">
									{c.actions!.map((a, i) => <li key={i} className="flex gap-2"><CircleDot className="mt-1.5 h-3 w-3 shrink-0 text-sauti-teal" /><span>{a}</span></li>)}
								</ul>
							)}
							{(c.due || (c.links?.length ?? 0) > 0) && (
								<div className="mt-3 flex flex-wrap gap-1.5">
									{c.due && <span className="flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"><CalendarClock className="h-3.5 w-3.5" /> Due {c.due}</span>}
									{c.links?.map((l) => (
										<a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" title={l.url} className="flex max-w-[260px] items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-xs text-[#37352f] hover:bg-black/[0.03]">
											<ExternalLink className="h-3 w-3 shrink-0 text-[#787774]" /><span className="truncate">{l.label || host(l.url)}</span>
										</a>
									))}
								</div>
							)}
						</article>
					);
				})}
			</div>
		</div>
	);
}

let accountsOnce: Promise<AccountView[]> | null = null;
const myAccounts = () => (accountsOnce ??= unwrap(listAccounts()).catch(() => { accountsOnce = null; return [] as AccountView[]; }));
const escHtml = (x: string) => x.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const toHtml = (body: string) => body.trim().split(/\n{2,}/).map((p) => `<p>${escHtml(p).replace(/\n/g, "<br>")}</p>`).join("");

/** An email the assistant suggests. Nothing is sent until the person checks it and presses Send. */
function DraftCard({ draft }: { draft: Draft }) {
	const { toast } = useToast();
	const [accounts, setAccounts] = useState<AccountView[]>([]);
	const [accountId, setAccountId] = useState(draft.accountId ?? "");
	const [to, setTo] = useState(draft.to.join(", "));
	const [subject, setSubject] = useState(draft.subject);
	const [body, setBody] = useState(draft.body);
	const [editing, setEditing] = useState(!draft.to.length);
	const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
	useEffect(() => { void myAccounts().then((a) => { setAccounts(a); setAccountId((cur) => cur || a[0]?.id || ""); }); }, []);

	const recipients = to.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
	const send = async () => {
		if (!accountId) { toast({ title: "Connect a mailbox first", description: "Add one in Mail, then send from here.", variant: "destructive" }); return; }
		if (!recipients.length) { setEditing(true); toast({ title: "Who is it to?", description: "Add at least one email address.", variant: "destructive" }); return; }
		setState("sending");
		try {
			await unwrap(sendMail({ accountId, to: recipients, subject, html: toHtml(body), inReplyTo: draft.accountId === accountId ? draft.inReplyTo ?? null : null, references: draft.accountId === accountId && draft.inReplyTo ? [draft.inReplyTo] : undefined }));
			setState("sent");
			toast({ title: "Sent", description: `To ${recipients.join(", ")}` });
		} catch (e) {
			setState("idle");
			toast({ title: "Could not send it", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
		}
	};
	const inMail = `/dashboard/mjengo/mail?to=${encodeURIComponent(recipients.join(","))}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

	return (
		<article className={cn("rounded-2xl border bg-white p-4 text-sm leading-6 shadow-[0_1px_3px_rgba(0,0,0,0.04)]", state === "sent" ? "border-sauti-teal/40" : "border-black/10")}>
			<p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[#9b9a97]">
				<Send className="h-3.5 w-3.5" /> Draft email{draft.why ? <span className="normal-case tracking-normal text-[#787774]">· {draft.why}</span> : null}
			</p>
			{editing && state !== "sent" ? (
				<div className="grid gap-2">
					{accounts.length > 1 && (
						<select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Send from" className="h-9 rounded-md border border-black/10 bg-white px-2 text-sm">
							{accounts.map((a) => <option key={a.id} value={a.id}>From {a.email}</option>)}
						</select>
					)}
					<Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="To (email addresses)" aria-label="To" />
					<Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" aria-label="Subject" />
					<Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={8} aria-label="Message" className="text-sm leading-6" />
				</div>
			) : (
				<div>
					<p className="text-[13px] text-[#787774]">To <span className="text-[#37352f]">{recipients.join(", ") || "nobody yet"}</span>{accounts.length > 1 && accountId ? <> · from {accounts.find((a) => a.id === accountId)?.email}</> : null}</p>
					<p className="font-semibold text-[#37352f]">{subject}</p>
					<p className="mt-2 whitespace-pre-wrap text-[#37352f]">{body}</p>
				</div>
			)}
			<div className="mt-3 flex flex-wrap items-center gap-2">
				{state === "sent" ? (
					<span className="flex items-center gap-1.5 text-sm font-medium text-sauti-teal"><Check className="h-4 w-4" /> Sent</span>
				) : (
					<>
						<button type="button" onClick={send} disabled={state === "sending"} className="flex items-center gap-1.5 rounded-lg bg-sauti-teal px-3 py-1.5 text-xs font-semibold text-white hover:bg-sauti-dark disabled:opacity-60">
							{state === "sending" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Send
						</button>
						<button type="button" onClick={() => setEditing((v) => !v)} className="flex items-center gap-1.5 rounded-lg border border-black/10 px-3 py-1.5 text-xs font-medium text-[#37352f] hover:bg-black/[0.03]"><Pencil className="h-3.5 w-3.5" /> {editing ? "Done" : "Edit"}</button>
						<Link href={inMail} className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[#787774] hover:bg-black/5"><Mail className="h-3.5 w-3.5" /> Open in Mail</Link>
					</>
				)}
			</div>
		</article>
	);
}
