import { NextResponse } from "next/server";
import { runSuiteReads, type SuiteRead } from "@/lib/server/suite-reads";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/suite/read?r=[{"k":"entities:grant","name":"entities","args":["grant"]}, ...]
 * A Mjengo screen's data, read side by side (see lib/server/suite-reads.ts for why this is not a server action).
 */
export async function GET(req: Request) {
	let reads: SuiteRead[] = [];
	try {
		const raw = JSON.parse(new URL(req.url).searchParams.get("r") ?? "[]");
		if (Array.isArray(raw)) {
			reads = raw
				.filter((x) => x && typeof x.k === "string" && typeof x.name === "string")
				.map((x) => ({ k: String(x.k).slice(0, 300), name: String(x.name).slice(0, 40), args: Array.isArray(x.args) ? x.args : [] }));
		}
	} catch {
		return NextResponse.json({ error: "Bad request" }, { status: 400 });
	}
	const results = await runSuiteReads(reads);
	return NextResponse.json(results, { headers: { "Cache-Control": "private, no-store" } });
}
