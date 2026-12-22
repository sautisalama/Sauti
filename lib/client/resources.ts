"use client";

/**
 * What each Mjengo screen loads first, named once. The screens read these through `swr` (so a held copy paints at
 * once) and the start-up warmer primes the same keys (so there is a copy to paint before the screen is ever opened).
 */
import { addDays, endOfMonth, endOfWeek, startOfMonth, startOfWeek } from "date-fns";
import type { Result } from "@/lib/action-result";
import type { getOverview, listAdmins, listDocuments, listEntities, getTodoBoard, Kind } from "@/app/actions/mjengo";
import type { suiteStatus } from "@/app/actions/mjengo-nav";
import { side } from "./side";
import { suiteRead } from "./suite-read";
import type { listTemplates } from "@/app/actions/mjengo-templates";
import type { listAssets } from "@/app/actions/mjengo-ai";
import type { financeFiles, financeInvoices, financeReceipts } from "@/app/actions/finance";
import type { channelsState, listPosts } from "@/app/actions/mjengo-content";
import type { listMeetings } from "@/app/actions/mjengo-meet";
import type { listContacts } from "@/app/actions/mjengo-contacts";
import type { calendarMonth } from "@/app/actions/mjengo-calendar";
import type { filesHub } from "@/app/actions/mjengo-files";
import type { getCaughtUp, getMailToAnswer } from "@/app/actions/mjengo-caughtup";
import type { getDigest } from "@/app/actions/mjengo-workflow";
import type { listVault, searchFiles } from "@/app/actions/vault";
import { peek, revalidate, swr } from "./swr";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fn = (...a: any[]) => Promise<unknown>;
/** What a plain read returns. */
type Data<F extends Fn> = Awaited<ReturnType<F>>;
/** What a guarded read returns once unwrapped. */
type Ok<F extends Fn> = Awaited<ReturnType<F>> extends Result<infer T> ? T : never;

export interface Resource<T> { key: string; fetch: () => Promise<T> }
const res = <T,>(key: string, fetch: () => Promise<T>): Resource<T> => ({ key, fetch });

// Every read goes through a plain request (lib/client/suite-read.ts), never the server-action queue.
export const R = {
	overview: res("overview", () => suiteRead<Data<typeof getOverview>>("overview")),
	suite: res("suite", () => suiteRead<Data<typeof suiteStatus>>("suite")),
	nav: res("nav", async () => { const r = await side(["nav"]); if (!r.nav) throw new Error("nav missing"); return r.nav; }),
	entities: (kind: Kind) => res(`entities:${kind}`, () => suiteRead<Data<typeof listEntities>>("entities", [kind])),
	admins: res("admins", () => suiteRead<Data<typeof listAdmins>>("admins")),
	templates: (kind: "design" | "invoice" | "budget") => res(`templates:${kind}`, () => suiteRead<Ok<typeof listTemplates>>("templates", [kind])),
	assets: res("assets", () => suiteRead<Ok<typeof listAssets>>("assets")),
	documents: res("documents", () => suiteRead<Data<typeof listDocuments>>("documents")),
	written: res("written", () => suiteRead<Ok<typeof searchFiles>>("written")),
	todos: res("todos", () => suiteRead<Data<typeof getTodoBoard>>("todos")),
	invoices: res("fin:invoices", () => suiteRead<Ok<typeof financeInvoices>>("invoices")),
	receipts: res("fin:receipts", () => suiteRead<Ok<typeof financeReceipts>>("receipts")),
	financeFiles: res("fin:files", () => suiteRead<Ok<typeof financeFiles>>("financeFiles")),
	posts: res("content:posts", () => suiteRead<Ok<typeof listPosts>>("posts")),
	channels: res("content:channels", () => suiteRead<Ok<typeof channelsState> | null>("channels")),
	meetings: res("meetings", () => suiteRead<Ok<typeof listMeetings>>("meetings")),
	contacts: (q = "") => res(`contacts:${q}`, () => suiteRead<Ok<typeof listContacts>>("contacts", [q])),
	vault: (tab: "mine" | "shared" | "folder" = "mine", folderId: string | null = null) => res(`vault:${tab}:${folderId ?? ""}`, () => suiteRead<Ok<typeof listVault>>("vault", [tab, folderId])),
	hub: res("files:hub", () => suiteRead<Ok<typeof filesHub>>("hub")),
	caughtUp: res("caughtup", () => suiteRead<Ok<typeof getCaughtUp>>("caughtUp")),
	digest: res("digest", () => suiteRead<Ok<typeof getDigest>>("digest")),
	mailToAnswer: res("mail-to-answer", () => suiteRead<Ok<typeof getMailToAnswer>>("mailToAnswer")),
	/** The month grid the calendar shows (weeks start on Monday), keyed by its first day. */
	calendar: (month: Date) => {
		const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
		const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
		return res(`calendar:${gridStart.toISOString()}`, () => suiteRead<Ok<typeof calendarMonth>>("calendar", [gridStart.toISOString(), addDays(gridEnd, 1).toISOString()]));
	},
};

/** For a screen: the held copy at once, then the fresh one. */
export function fromCache<T>(r: Resource<T>, onData: (v: T) => void, opts?: { maxAge?: number; onError?: (e: unknown) => void }) {
	return swr(r.key, r.fetch, onData, opts);
}
/** Fetch now and keep the copy (after a change, or a pull to refresh). */
export const fresh = <T,>(r: Resource<T>) => revalidate(r.key, r.fetch);
/** The held copy, if any, however old. */
export const held = <T,>(r: Resource<T>) => peek<T>(r.key)?.value;
