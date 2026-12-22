import "server-only";
import { looseAdmin } from "@/lib/loose-db";
import { entitiesFor, type EntityKind } from "@/lib/mjengo/entity-view";

const WORK_WORDS = /\b(tasks?|to-?dos?|overdue|late|deadlines?|due|missed|behind|organi[sz]ations?|funders?|partners?|donors?|grants?|opportunit(y|ies)|projects?|fellowships?|apolog\w*|follow[- ]?up|chase|remind\w*|what (do|should) i|my (week|day|work|plate)|priorit\w*|catch ?up)\b/i;
const CLOSED = new Set(["won", "lost", "passed", "awarded", "declined", "closed", "completed", "cancelled", "withdrawn"]);
const DAY = 86400_000;
const iso = (offset = 0) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const s = (v: unknown, max = 200) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * The person's work, for questions about tasks, deadlines and the organisations they deal with: their open tasks, the
 * grants, opportunities, projects and fellowships they may see (with deadlines worked out as passed or near), and the
 * contacts at any organisation the question names. Read through the same access rules as the lists themselves.
 * Empty when the question is not about work and names none of their records.
 */
export async function workContext(actor: { id: string; email: string }, question: string, history: { role: string; content: string }[] = []): Promise<string> {
	const db = looseAdmin();
	const [entities, { data: todos }] = await Promise.all([
		entitiesFor(actor).catch(() => []),
		db.from("mjengo_todos").select("id, title, notes, due_date, status, entity_type, entity_id").contains("assignee_ids", [actor.id]).neq("status", "done").order("due_date", { ascending: true, nullsFirst: false }).limit(60),
	]);

	const q = question.toLowerCase();
	const orgOf = (r: Record<string, unknown>) => s(r.funder) || s(r.organisation) || s(r.partner) || s(r.host) || "";
	const named = entities.filter((e) => {
		const t = e.title.toLowerCase();
		const o = orgOf(e.row).toLowerCase();
		return (t.length > 3 && q.includes(t)) || (o.length > 2 && q.includes(o));
	});
	const followUp = [...history].reverse().find((m) => m.role === "assistant")?.content.includes("```action") ?? false;
	if (!WORK_WORDS.test(question) && !named.length && !followUp) return "";

	const today = iso();
	const titleOf = new Map(entities.map((e) => [`${e.kind}:${e.id}`, e]));
	const taskLines = ((todos ?? []) as { id: string; title: string; notes: string | null; due_date: string | null; status: string; entity_type: string | null; entity_id: string | null }[]).map((t) => {
		const state = !t.due_date ? "no due date" : t.due_date < today ? `OVERDUE, was due ${t.due_date}` : t.due_date === today ? "due TODAY" : `due ${t.due_date}`;
		const about = t.entity_type && t.entity_id ? titleOf.get(`${t.entity_type}:${t.entity_id}`) : null;
		return `- ${t.title} (${state}, ${t.status})${about ? ` for the ${about.kind} "${about.title}"${orgOf(about.row) ? ` with ${orgOf(about.row)}` : ""}` : ""}${t.notes ? `. Notes: ${s(t.notes, 160)}` : ""}`;
	});

	const open = entities.filter((e) => !CLOSED.has(String(e.row.status)));
	const dateOf = (kind: EntityKind, r: Record<string, unknown>) => String((kind === "project" ? r.end_date : r.deadline) ?? "").slice(0, 10);
	const ranked = [...named, ...open.filter((e) => !named.includes(e))]
		.map((e) => ({ e, date: dateOf(e.kind, e.row) }))
		.sort((a, b) => (named.includes(a.e) ? -1 : 0) - (named.includes(b.e) ? -1 : 0) || (a.date || "9999").localeCompare(b.date || "9999"))
		.slice(0, 50);
	const recordLines = ranked.map(({ e, date }) => {
		const r = e.row;
		const sent = ["submitted", "applied"].includes(String(r.status));
		const when = !/^\d{4}-\d{2}-\d{2}$/.test(date) ? "no deadline" : sent ? `deadline ${date}, already ${r.status}` : date < today ? `DEADLINE PASSED on ${date}` : date <= iso(7) ? `deadline SOON, ${date}` : `deadline ${date}`;
		const extra = named.includes(e) ? `${s(r.description, 400) ? ` About: ${s(r.description, 400)}.` : ""}${s(r.notes, 300) ? ` Notes: ${s(r.notes, 300)}.` : ""}` : "";
		return `- ${e.kind} "${e.title}"${orgOf(r) ? ` with ${orgOf(r)}` : ""}: ${String(r.status ?? "")}, ${when}${s(r.link) || s(r.source_url) ? `, link ${s(r.link) || s(r.source_url)}` : ""}.${extra}`;
	});

	// Who to write to at the organisations in question.
	const orgs = [...new Set((named.length ? named : ranked.slice(0, 15).map((x) => x.e)).map((e) => orgOf(e.row)).filter((o) => o.length > 2))].slice(0, 8);
	let contactLines: string[] = [];
	if (orgs.length) {
		const { data } = await db.from("mjengo_contacts").select("name, email, organisation, title").or(orgs.map((o) => `organisation.ilike.%${o.replace(/[%,()*]/g, " ").trim()}%`).join(",")).not("email", "is", null).limit(20);
		contactLines = ((data ?? []) as { name: string; email: string; organisation: string | null; title: string | null }[]).map((c) => `- ${c.name}${c.title ? `, ${c.title}` : ""} at ${c.organisation}: ${c.email}`);
	}

	return [
		`The person's own work in the suite (today is ${today}). Use it to say what they need to do, what is late and what is coming up. Be specific: name the task or record and its date.`,
		taskLines.length ? `Their open tasks:\n${taskLines.join("\n")}` : "They have no open tasks.",
		recordLines.length ? `Grants, opportunities, projects and fellowships they can see:\n${recordLines.join("\n")}` : "",
		contactLines.length ? `Contacts at these organisations:\n${contactLines.join("\n")}` : "",
	].filter(Boolean).join("\n\n");
}

/**
 * How the assistant offers to do things: send an email (an apology, a request, a follow-up, a reply) or act on emails
 * in Mail (archive, unsubscribe, ...). It never does any of it itself: each offer is a card the person must confirm.
 */
export const ACTION_RULES = [
	"You can offer to do things for the person, but you never do them yourself and never say they are done. Every offer is shown to them as a card that states what you understood and waits for their yes. So before offering, say in one plain sentence what you understood they want, and ask whether to go ahead.",
	"When a deadline has passed, a task is late, an email needs an answer, or someone is waiting on them, suggest what to do about it, for example an apology, a request for an extension, a follow-up, a reply or a thank-you.",
	"Put offers in one fenced block that starts with ```action and holds a JSON array, at most 5 items. Two kinds:",
	'An email to send: {"type":"email","understood":"What you understood they want","why":"Why this email, in a few words","to":["name@example.org"],"subject":"...","body":"The full email in plain text, with a greeting and a sign-off from the person","replyTo":"M3 when it answers one of the emails, otherwise leave it out"}',
	'Something to do to emails in Mail: {"type":"mail","op":"archive | trash | spam | read | unread | star | unstar | unsubscribe","understood":"What you understood, naming the emails or senders","refs":["M3","M7"]}',
	"Use \"unsubscribe\" only for emails marked LIST. Only use refs from the inbox you were shown, and only the ones that match what they asked; when you are unsure which emails they mean, ask instead of offering. Use only email addresses from the contacts or emails you were given; leave \"to\" empty when you do not know it.",
	"If they asked for something you cannot offer (moving to a folder, a label, a calendar change), say so plainly.",
].join("\n");
