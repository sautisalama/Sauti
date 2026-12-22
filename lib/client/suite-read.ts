"use client";

type Pending = { name: string; args: unknown[]; waiters: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[] };

let pending = new Map<string, Pending>();
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * A Mjengo screen's data by a plain request (app/api/suite/read) instead of a server action, so it never
 * waits behind an autosave or another screen. Reads asked for in the same moment share one request.
 */
export function suiteRead<T>(name: string, args: unknown[] = []): Promise<T> {
	const k = `${name}:${JSON.stringify(args)}`;
	return new Promise<T>((resolve, reject) => {
		const entry = pending.get(k) ?? { name, args, waiters: [] };
		entry.waiters.push({ resolve: resolve as (v: unknown) => void, reject });
		pending.set(k, entry);
		if (!timer) timer = setTimeout(flush, 15);
	});
}

async function flush() {
	const batch = pending;
	pending = new Map();
	timer = null;
	const body = [...batch.entries()].map(([k, e]) => ({ k, name: e.name, args: e.args }));
	const fail = (err: unknown) => batch.forEach((e) => e.waiters.forEach((w) => w.reject(err)));
	try {
		const res = await fetch(`/api/suite/read?r=${encodeURIComponent(JSON.stringify(body))}`, { credentials: "same-origin", cache: "no-store" });
		if (!res.ok) return fail(new Error(res.status === 401 ? "Please sign in again" : "Could not load"));
		const results = (await res.json()) as Record<string, { ok: true; data: unknown } | { ok: false; error: string }>;
		batch.forEach((e, k) => {
			const r = results[k];
			e.waiters.forEach((w) => (r?.ok ? w.resolve(r.data) : w.reject(new Error(r && !r.ok ? r.error : "Could not load"))));
		});
	} catch (err) {
		fail(err);
	}
}
