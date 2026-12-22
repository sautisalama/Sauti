import "server-only";
import { getOverview, listAdmins, listDocuments, listEntities, getTodoBoard, type Kind } from "@/app/actions/mjengo";
import { suiteStatus } from "@/app/actions/mjengo-nav";
import { listTemplates } from "@/app/actions/mjengo-templates";
import { listAssets } from "@/app/actions/mjengo-ai";
import { financeFiles, financeInvoices, financeReceipts } from "@/app/actions/finance";
import { channelsState, listPosts } from "@/app/actions/mjengo-content";
import { listMeetings } from "@/app/actions/mjengo-meet";
import { listContacts } from "@/app/actions/mjengo-contacts";
import { calendarMonth } from "@/app/actions/mjengo-calendar";
import { filesHub } from "@/app/actions/mjengo-files";
import { getCaughtUp, getMailToAnswer } from "@/app/actions/mjengo-caughtup";
import { getDigest } from "@/app/actions/mjengo-workflow";
import { listVault, searchFiles } from "@/app/actions/vault";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** A guarded action's result, turned back into a value or a thrown message. */
async function value<T>(p: Promise<Result<T>>): Promise<T> {
	const r = await p;
	if (!r.ok) throw new Error(r.error);
	return r.data;
}

const KINDS = new Set<Kind>(["grant", "opportunity", "project", "fellowship"]);
const TEMPLATE_KINDS = new Set(["design", "invoice", "budget"]);
const VAULT_TABS = new Set(["mine", "shared", "folder"]);
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.slice(0, max) : "");

/**
 * The reads each Mjengo screen makes, by name. They are the same functions the screens used to call as
 * server actions, and each still checks who is asking. Served through a plain GET route
 * (app/api/suite/read) because the browser runs server actions one at a time: a screen's own data must
 * never wait behind an autosave or another screen's request.
 */
const READS: Record<string, (args: unknown[]) => Promise<unknown>> = {
	overview: () => getOverview(),
	suite: () => suiteStatus(),
	entities: ([kind]) => {
		if (!KINDS.has(kind as Kind)) throw new Error("Unknown kind");
		return listEntities(kind as Kind);
	},
	admins: () => listAdmins(),
	templates: ([kind]) => {
		if (!TEMPLATE_KINDS.has(str(kind))) throw new Error("Unknown template kind");
		return value(listTemplates(kind as "design" | "invoice" | "budget"));
	},
	assets: () => value(listAssets()),
	documents: ([opts]) => {
		const o = (opts && typeof opts === "object" ? opts : {}) as { kind?: unknown; entityId?: unknown };
		if (o.kind !== undefined && !KINDS.has(o.kind as Kind)) throw new Error("Unknown kind");
		return listDocuments({ kind: o.kind as Kind | undefined, entityId: o.entityId ? str(o.entityId, 100) : undefined });
	},
	written: () => value(searchFiles("")),
	todos: () => getTodoBoard(),
	invoices: () => value(financeInvoices()),
	receipts: () => value(financeReceipts()),
	financeFiles: () => value(financeFiles()),
	posts: () => value(listPosts()),
	channels: () => value(channelsState()).catch(() => null),
	meetings: () => value(listMeetings()),
	contacts: ([q]) => value(listContacts(str(q, 200))),
	vault: ([tab, folderId]) => {
		if (!VAULT_TABS.has(str(tab))) throw new Error("Unknown vault tab");
		return value(listVault(tab as never, folderId ? str(folderId, 100) : null));
	},
	hub: () => value(filesHub()),
	caughtUp: () => value(getCaughtUp()),
	digest: () => value(getDigest()),
	mailToAnswer: () => value(getMailToAnswer()),
	calendar: ([start, end]) => value(calendarMonth(str(start, 40), str(end, 40))),
};

export type SuiteRead = { k: string; name: string; args?: unknown[] };
export type SuiteReadResult = { ok: true; data: unknown } | { ok: false; error: string };

/** Runs a batch of reads side by side; each one succeeds or fails on its own. */
export async function runSuiteReads(reads: SuiteRead[]): Promise<Record<string, SuiteReadResult>> {
	const out = await Promise.all(
		reads.slice(0, 40).map(async ({ k, name, args }): Promise<[string, SuiteReadResult]> => {
			const fn = Object.prototype.hasOwnProperty.call(READS, name) ? READS[name] : null;
			if (!fn) return [k, { ok: false, error: "Unknown read" }];
			try {
				return [k, { ok: true, data: await fn(Array.isArray(args) ? args.slice(0, 4) : []) }];
			} catch (e) {
				return [k, { ok: false, error: e instanceof Error ? e.message : "Could not load" }];
			}
		}),
	);
	return Object.fromEntries(out);
}
