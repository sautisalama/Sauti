import { Database, Tables } from "@/types/db-schema";
import { createServerClient } from "@supabase/ssr";

import { NextResponse, type NextRequest } from "next/server";

export async function updateSession(request: NextRequest) {
	// The page path goes along to the server components (the dashboard layout loads only what that page uses).
	// Whatever a client sends in this header is replaced; it only steers preloading, never access.
	const forward = () => {
		const headers = new Headers(request.headers);
		headers.set("x-ss-path", request.nextUrl.pathname);
		return NextResponse.next({ request: { headers } });
	};
	let supabaseResponse = forward();

	const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
	const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
	if (!supabaseUrl || !supabaseAnonKey) {
		console.error(
			"Supabase env vars are missing in middleware. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (or SUPABASE_URL and SUPABASE_ANON_KEY)."
		);
		return supabaseResponse;
	}

	const supabase = createServerClient<Database>(
		supabaseUrl,
		supabaseAnonKey,
		{
			cookies: {
				getAll() {
					return request.cookies.getAll();
				},
				setAll(cookiesToSet) {
					cookiesToSet.forEach(({ name, value, options }) =>
						request.cookies.set(name, value)
					);
					supabaseResponse = forward();
					cookiesToSet.forEach(({ name, value, options }) =>
						supabaseResponse.cookies.set(name, value, options)
					);
				},
			},
		}
	);


	// Do not run code between createServerClient and
	// supabase.auth.getUser(). A simple mistake could make it very hard to debug
	// issues with users being randomly logged out.

	// IMPORTANT: DO NOT REMOVE auth.getUser()

	const {
		data: { user },
	} = await supabase.auth.getUser();

	// Everything not listed here requires a signed-in user. Search engines and
	// logged-out visitors must be able to reach marketing pages, the sitemap,
	// robots.txt and the PWA manifest — these were previously redirected to /signin.
	const PUBLIC_PREFIXES = [
		"/signin",
		"/signup",
		"/auth/setup-password",
		"/error",
		"/api",
		"/privacy-policy",
		"/terms-conditions",
		"/data-privacy",
		"/faq",
		"/about",
		"/contact",
		"/programs",
		"/impact",
		"/volunteer",
		"/learn",
		"/publications",
		"/share-preview",
		"/report-abuse",
		"/schedule",
		"/sitemap.xml",
		"/robots.txt",
		"/manifest.webmanifest",
		"/~offline",
		"/f", // public forms from the Mjengo suite
		"/d", // documents shared with anyone who has the link
		"/meet", // call links work for guests
		"/join", // group invite pages show a preview before asking you to sign in
		"/connect", // a shared Sauti ID shows who it is (and its link preview) before asking you to sign in
	];
	const path = request.nextUrl.pathname;
	// An OAuth redirect that fell back to the site root (for example on Android, when the app link was not on
	// the allow list) carries the sign-in code with it: finish the sign-in instead of showing the landing page.
	if (path === "/" && request.nextUrl.searchParams.has("code")) {
		const url = request.nextUrl.clone();
		url.pathname = "/api/auth/callback";
		return NextResponse.redirect(url);
	}
	const isPublic = path === "/" || PUBLIC_PREFIXES.some((p) => path === p || path.startsWith(p.endsWith("/") ? p : `${p}/`) || (p === "/api" && path.startsWith("/api")));

	if (!user && !isPublic) {
		// A shared dashboard link opened by a link-preview crawler (or anyone signed out) gets a small page that
		// carries the section's own preview and then sends people to sign in, instead of a bare redirect.
		if (path.startsWith("/dashboard")) {
			const preview = request.nextUrl.clone();
			preview.pathname = `/share-preview${path}`;
			return NextResponse.rewrite(preview);
		}
		const url = request.nextUrl.clone();
		url.pathname = "/signin";
		// Bring the visitor back to where they were going after they sign in.
		url.search = "";
		if (path.startsWith("/dashboard") || path.startsWith("/connect")) url.searchParams.set("next", path + request.nextUrl.search);
		return NextResponse.redirect(url);
	}

	// The profile (device check, admin landing) only matters for dashboard pages and the pages that redirect
	// a signed-in person. API calls and the public site skip it, and so do link prefetches: the dashboard layout
	// checks the device again when the page is actually opened.
	const isPrefetch = request.headers.has("next-router-prefetch") || request.headers.get("purpose") === "prefetch";
	const needsProfile = !isPrefetch && (path.startsWith("/dashboard") || path === "/" || path.startsWith("/signin") || path.startsWith("/signup"));

	// Handle authentication and device authorization
	if (user && needsProfile) {
		// Verify device authorization
		const { data: profile } = await supabase
			.from("profiles")
			.select("settings, devices, is_admin")
			.eq("id", user.id)
			.single();

		const settings = profile?.settings as NonNullable<Tables<"profiles">["settings"]>;
		const deviceId = request.cookies.get("ss_device_id")?.value;
		const activeDevices = (profile?.devices || []) as { id: string }[];
		
		// Registration happens in sign-in actions/callbacks.
		// If tracking is enabled, the device MUST be in the activeDevices list IF deviceId is present.
		// If deviceId is missing, we don't nuke the session here to avoid logout loops on cookie desync,
		// but we still deny if deviceId is present and NOT in the list.
		const isAuthorized =
			!settings ||
			typeof settings !== 'object' ||
			!('device_tracking_enabled' in settings) ||
			!settings.device_tracking_enabled ||
			!deviceId || // Lenient if cookie is missing (client-side heartbeat will re-sync)
			activeDevices.length === 0 || // Nothing registered yet: getUser() registers this device
			Date.now() - (user.last_sign_in_at ? new Date(user.last_sign_in_at).getTime() : 0) < 10 * 60 * 1000 || // Just signed in
			activeDevices.some((d) => d.id === deviceId);

		// 1. Block dashboard access for unauthorized devices
		if (!isAuthorized && request.nextUrl.pathname.startsWith("/dashboard")) {
			console.warn(
				`[Middleware] Unauthorized device ${deviceId} for user ${user.id}. Revoking session local to this device.`
			);
			
			// Destructive but LOCAL sign out - prevent global nuke of all devices
			await supabase.auth.signOut({ scope: 'local' });
			
			const url = request.nextUrl.clone();
			url.pathname = "/signin";
			url.searchParams.set("error", "unauthorized_device");
			
			// Create redirect response
			const redirectResponse = NextResponse.redirect(url);
			
			// IMPORTANT: Copy Supabase response cookies to the redirect
			// This ensures session state (like the signout result) is preserved
			supabaseResponse.cookies.getAll().forEach(cookie => {
				const { name, value, ...options } = cookie;
				redirectResponse.cookies.set(name, value, options);
			});
			
			return redirectResponse;
		}

		// The public site's "Dashboard" button asks for `/dashboard?resume`: send them back to the dashboard they were last on.
		if (isAuthorized && request.nextUrl.pathname === "/dashboard" && request.nextUrl.searchParams.has("resume")) {
			const url = request.nextUrl.clone();
			url.search = "";
			const last = request.cookies.get(`ss_suite_${user.id}`)?.value;
			url.pathname = profile?.is_admin && last === "mjengo" ? "/dashboard/mjengo" : profile?.is_admin && last === "admin" ? "/dashboard/admin" : "/dashboard";
			const redirectResponse = NextResponse.redirect(url);
			supabaseResponse.cookies.getAll().forEach((cookie) => {
				const { name, value, ...options } = cookie;
				redirectResponse.cookies.set(name, value, options);
			});
			return redirectResponse;
		}

		// 2. Redirect authorized users away from auth pages and the landing page
		// (but NOT from /auth/setup-password — invite recipients need to set their password first)
		if (
			isAuthorized &&
			(request.nextUrl.pathname.startsWith("/signin") ||
				request.nextUrl.pathname.startsWith("/signup") ||
				// `/?site` lets a signed-in person view the public homepage without signing out.
				(request.nextUrl.pathname === "/" && !request.nextUrl.searchParams.has("site")))
		) {
			const url = request.nextUrl.clone();
			// Everyone lands on the dashboard, unless this person last left an admin or Mjengo suite.
			const last = request.cookies.get(`ss_suite_${user.id}`)?.value;
			url.pathname = profile?.is_admin && last === "mjengo" ? "/dashboard/mjengo" : profile?.is_admin && last === "admin" ? "/dashboard/admin" : "/dashboard";
			const redirectResponse = NextResponse.redirect(url);
			
			// Sync cookies here too
			supabaseResponse.cookies.getAll().forEach(cookie => {
				const { name, value, ...options } = cookie;
				redirectResponse.cookies.set(name, value, options);
			});
			
			return redirectResponse;
		}
	}

	// IMPORTANT: You *must* return the supabaseResponse object as it is.
	// If you're creating a new response object with NextResponse.next() make sure to:
	// 1. Pass the request in it, like so:
	//    const myNewResponse = NextResponse.next({ request })
	// 2. Copy over the cookies, like so:
	//    myNewResponse.cookies.setAll(supabaseResponse.cookies.getAll())
	// 3. Change the myNewResponse object to fit your needs, but avoid changing
	//    the cookies!
	// 4. Finally:
	//    return myNewResponse
	// If this is not done, you may be causing the browser and server to go out
	// of sync and terminate the user's session prematurely!

	return supabaseResponse;
}
