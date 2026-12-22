import type { Cookie, Session } from "electron";

const KEEP_DAYS = 400; // Chromium's own ceiling for cookie lifetimes

/**
 * Chromium throws away "session" cookies (no expiry date) when the app closes, which is how many
 * sites keep you signed in. Give each one an expiry date as it is set, so logins survive restarts.
 * Cookies that already have an expiry date are left alone, and a site can still sign you out.
 */
export function keepSessionCookies(ses: Session): void {
	const busy = new Set<string>();
	// Write cookies to disk soon after they change, so a crash or forced close does not lose a login.
	let flushTimer: NodeJS.Timeout | null = null;
	const flushSoon = () => {
		if (flushTimer) return;
		flushTimer = setTimeout(() => { flushTimer = null; void ses.cookies.flushStore().catch(() => undefined); }, 2000);
	};
	ses.cookies.on("changed", (_event, cookie: Cookie, _cause, removed) => {
		flushSoon();
		if (removed || !cookie.session || !cookie.domain) return;
		const key = `${cookie.domain}|${cookie.path}|${cookie.name}`;
		if (busy.has(key)) return;
		busy.add(key);
		const host = cookie.domain.replace(/^\./, "");
		ses.cookies
			.set({
				url: `${cookie.secure ? "https" : "http"}://${host}${cookie.path || "/"}`,
				name: cookie.name,
				value: cookie.value,
				// Host-only cookies (and __Host- ones) must not be given a domain.
				domain: cookie.hostOnly ? undefined : cookie.domain,
				path: cookie.path,
				secure: cookie.secure,
				httpOnly: cookie.httpOnly,
				sameSite: cookie.sameSite,
				expirationDate: Math.floor(Date.now() / 1000) + KEEP_DAYS * 86400,
			})
			.catch(() => undefined)
			.finally(() => busy.delete(key));
	});
}
