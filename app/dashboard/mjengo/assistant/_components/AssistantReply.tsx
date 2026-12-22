"use client";

import Link from "next/link";
import { formatDistanceToNowStrict, parseISO } from "date-fns";
import { Archive, BellOff, CalendarClock, Check, CircleDot, Copy, ExternalLink, Loader2, Mail, MailCheck, MailX, Pencil, Send, ShieldAlert, Star, StarOff, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { unwrap } from "@/lib/action-result";
import { actOnMessages, listAccounts, sendMail, unsubscribe, type AccountView } from "@/app/actions/mjengo-mail";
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

interface Draft { type: "email"; why?: string; understood?: string; to: string[]; subject: string; body: string; accountId?: string; inReplyTo?: string | null }
type MailOp = "archive" | "trash" | "spam" | "read" | "unread" | "star" | "unstar" | "unsubscribe";
interface MailOpAction { type: "mail"; op: MailOp; understood?: string; items: { ref: string; accountId: string; mailbox: string; uid: number; from: string; subject: string }[] }
type Action = Draft | MailOpAction;

type Part = { kind: "text"; text: string } | { kind: "cards"; cards: Card[] } | { kind: "drafts"; drafts: Action[] } | { kind: "loading"; what: "mail" | "action" };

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
			if (Array.isArray(list) && list.length) parts.push(m[1] === "mail" ? { kind: "cards", cards: list as Card[] } : { kind: "drafts", drafts: (list as Action[]).filter((d) => d && (d.type === "mail" ? Array.isArray(d.items) && d.items.length > 0 : typeof d.body === "string")) });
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
				p.kind === "text" ? <Markdown key={i} text={p.text} /> : p.kind === "cards" ? <MailCards key={i} cards={p.cards} /> : p.kind === "drafts" ? <div key={i} className="my-4 grid gap-2.5">{p.drafts.map((d, k) => (d.type === "mail" ? <MailOpCard key={k} action={d} /> : <DraftCard key={k} draft={d} />))}</div> : (
					<p key={i} className="my-3 flex items-center gap-2 text-sm text-[#787774]"><Loader2 className="h-4 w-4 animate-spin" /> {p.what === "mail" ? "Laying out the emails" : "Getting it ready for you to check"}</p>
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
/** Whether this exact offer was already carried out (kept on this device, so a reopened chat does not offer it again). */
const doneKey = (o: unknown) => { const t = JSON.stringify(o); let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return `ss_ai_done:${h}`; };
const wasDone = (o: unknown) => { try { return localStorage.getItem(doneKey(o)) === "1"; } catch { return false; } };
const markDone = (o: unknown) => { try { localStorage.setItem(doneKey(o), "1"); } catch { /* no storage */ } };

/** What the assistant understood, shown above every offer so the person can check it before saying yes. */
function Understood({ text }: { text?: string }) {
	if (!text) return null;
	return <p className="mb-2 rounded-lg bg-[#f7f7f5] px-3 py-2 text-[13px] text-[#37352f]"><span className="font-medium">What I understood: </span>{text}</p>;
}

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
	const [state, setState] = useState<"idle" | "confirm" | "sending" | "sent">("idle");
	useEffect(() => { if (wasDone(draft)) setState("sent"); void myAccounts().then((a) => { setAccounts(a); setAccountId((cur) => cur || a[0]?.id || ""); }); }, [draft]);

	const recipients = to.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
	const ask = () => {
		if (!accountId) { toast({ title: "Connect a mailbox first", description: "Add one in Mail, then send from here.", variant: "destructive" }); return; }
		if (!recipients.length) { setEditing(true); toast({ title: "Who is it to?", description: "Add at least one email address.", variant: "destructive" }); return; }
		setEditing(false);
		setState("confirm");
	};
	const send = async () => {
		if (!accountId) { toast({ title: "Connect a mailbox first", description: "Add one in Mail, then send from here.", variant: "destructive" }); return; }
		if (!recipients.length) { setEditing(true); toast({ title: "Who is it to?", description: "Add at least one email address.", variant: "destructive" }); return; }
		setState("sending");
		try {
			await unwrap(sendMail({ accountId, to: recipients, subject, html: toHtml(body), inReplyTo: draft.accountId === accountId ? draft.inReplyTo ?? null : null, references: draft.accountId === accountId && draft.inReplyTo ? [draft.inReplyTo] : undefined }));
			setState("sent");
			markDone(draft);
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
			<Understood text={draft.understood} />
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
				) : state === "confirm" || state === "sending" ? (
					<Confirm question={`Send this to ${recipients.join(", ")}${accounts.length > 1 ? ` from ${accounts.find((a) => a.id === accountId)?.email}` : ""}?`} yes="Yes, send it" busy={state === "sending"} onYes={send} onNo={() => setState("idle")} />
				) : (
					<>
						<button type="button" onClick={ask} className="flex items-center gap-1.5 rounded-lg bg-sauti-teal px-3 py-1.5 text-xs font-semibold text-white hover:bg-sauti-dark disabled:opacity-60">
							<Send className="h-3.5 w-3.5" /> Send
						</button>
						<button type="button" onClick={() => setEditing((v) => !v)} className="flex items-center gap-1.5 rounded-lg border border-black/10 px-3 py-1.5 text-xs font-medium text-[#37352f] hover:bg-black/[0.03]"><Pencil className="h-3.5 w-3.5" /> {editing ? "Done" : "Edit"}</button>
						<Link href={inMail} className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[#787774] hover:bg-black/5"><Mail className="h-3.5 w-3.5" /> Open in Mail</Link>
					</>
				)}
			</div>
		</article>
	);
}

/** The explicit yes or no asked before anything happens. */
function Confirm({ question, yes, busy, onYes, onNo }: { question: string; yes: string; busy: boolean; onYes: () => void; onNo: () => void }) {
	return (
		<div className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
			<span className="min-w-0 flex-1 text-[13px] font-medium text-amber-950">{question}</span>
			<button type="button" onClick={onYes} disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-[#37352f] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} {yes}</button>
			<button type="button" onClick={onNo} disabled={busy} className="rounded-lg px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100">Not now</button>
		</div>
	);
}

const OPS: Record<MailOp, { label: string; verb: string; done: string; icon: typeof Archive }> = {
	archive: { label: "Archive", verb: "archive", done: "Archived", icon: Archive },
	trash: { label: "Move to Trash", verb: "move to Trash", done: "Moved to Trash", icon: Trash2 },
	spam: { label: "Mark as spam", verb: "mark as spam", done: "Marked as spam", icon: ShieldAlert },
	read: { label: "Mark as read", verb: "mark as read", done: "Marked as read", icon: MailCheck },
	unread: { label: "Mark as unread", verb: "mark as unread", done: "Marked as unread", icon: MailX },
	star: { label: "Star", verb: "star", done: "Starred", icon: Star },
	unstar: { label: "Remove star", verb: "remove the star from", done: "Star removed", icon: StarOff },
	unsubscribe: { label: "Unsubscribe", verb: "unsubscribe from", done: "Unsubscribed", icon: BellOff },
};

/** Something the assistant offers to do in Mail. It states what it understood, lists the emails, and waits for a yes. */
function MailOpCard({ action }: { action: MailOpAction }) {
	const { toast } = useToast();
	const meta = OPS[action.op] ?? OPS.archive;
	const Icon = meta.icon;
	const [items, setItems] = useState(action.items);
	const [state, setState] = useState<"idle" | "confirm" | "working" | "done">("idle");
	// Unsubscribing: senders that only offer a page to visit, for the person to open themselves.
	const [pages, setPages] = useState<{ from: string; url: string }[]>([]);
	const [notes, setNotes] = useState<string[]>([]);
	useEffect(() => { if (wasDone(action)) setState("done"); }, [action]);
	const n = items.length;
	const what = action.op === "unsubscribe" ? `${n} ${n === 1 ? "mailing list" : "mailing lists"}` : `${n} ${n === 1 ? "email" : "emails"}`;

	const run = async () => {
		setState("working");
		try {
			if (action.op === "unsubscribe") {
				const open: { from: string; url: string }[] = [];
				const said: string[] = [];
				for (const it of items) {
					const r = await unwrap(unsubscribe(it.accountId, it.mailbox, it.uid)).catch((e) => { said.push(`${it.from}: ${e instanceof Error ? e.message : "could not unsubscribe"}`); return null; });
					if (!r) continue;
					if (r.how === "link" && r.url) open.push({ from: it.from, url: r.url });
					else if (r.how === "none") said.push(`${it.from} gives no way to unsubscribe. Archive it or mark it as spam instead.`);
				}
				setPages(open);
				setNotes(said);
			} else {
				const groups = new Map<string, { accountId: string; mailbox: string; uids: number[] }>();
				for (const it of items) {
					const k = `${it.accountId}|${it.mailbox}`;
					const g = groups.get(k) ?? { accountId: it.accountId, mailbox: it.mailbox, uids: [] };
					g.uids.push(it.uid);
					groups.set(k, g);
				}
				for (const g of groups.values()) await unwrap(actOnMessages(g.accountId, g.mailbox, g.uids, action.op));
			}
			setState("done");
			markDone(action);
			toast({ title: meta.done, description: what });
		} catch (e) {
			setState("idle");
			toast({ title: `Could not ${meta.verb} them`, description: e instanceof Error ? e.message : undefined, variant: "destructive" });
		}
	};

	return (
		<article className={cn("rounded-2xl border bg-white p-4 text-sm leading-6 shadow-[0_1px_3px_rgba(0,0,0,0.04)]", state === "done" ? "border-sauti-teal/40" : "border-black/10")}>
			<p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[#9b9a97]"><Icon className="h-3.5 w-3.5" /> {meta.label} · {what}</p>
			<Understood text={action.understood} />
			<ul className="divide-y divide-black/[0.05] rounded-xl border border-black/[0.06]">
				{items.map((it) => (
					<li key={it.ref} className="flex items-center gap-2 px-3 py-1.5">
						<span className="min-w-0 flex-1 truncate"><span className="font-medium text-[#37352f]">{it.from}</span> <span className="text-[#787774]">{it.subject}</span></span>
						{state === "idle" && n > 1 && <button type="button" aria-label={`Leave out ${it.subject}`} title="Leave this one out" onClick={() => setItems((x) => x.filter((y) => y.ref !== it.ref))} className="rounded p-0.5 text-[#9b9a97] hover:bg-black/5 hover:text-[#37352f]"><X className="h-3.5 w-3.5" /></button>}
					</li>
				))}
			</ul>
			{state === "done" && (pages.length > 0 || notes.length > 0) && (
				<div className="mt-2 space-y-1 text-[13px]">
					{pages.map((p) => <p key={p.url}>{p.from} asks you to confirm on their page: <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-sauti-teal underline underline-offset-2">open it</a></p>)}
					{notes.map((t) => <p key={t} className="text-[#787774]">{t}</p>)}
				</div>
			)}
			<div className="mt-3 flex flex-wrap items-center gap-2">
				{state === "done" ? (
					<span className="flex items-center gap-1.5 text-sm font-medium text-sauti-teal"><Check className="h-4 w-4" /> {meta.done}</span>
				) : state === "confirm" || state === "working" ? (
					<Confirm question={`${meta.verb.charAt(0).toUpperCase() + meta.verb.slice(1)} ${what}?`} yes={`Yes, ${meta.verb}`} busy={state === "working"} onYes={run} onNo={() => setState("idle")} />
				) : (
					<button type="button" onClick={() => setState("confirm")} disabled={!n} className="flex items-center gap-1.5 rounded-lg bg-sauti-teal px-3 py-1.5 text-xs font-semibold text-white hover:bg-sauti-dark disabled:opacity-60"><Icon className="h-3.5 w-3.5" /> {meta.label}</button>
				)}
			</div>
		</article>
	);
}
