import { Database, Tables } from "@/types/db-schema";
import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { registerDevice, type TrackedDevice } from "@/lib/user-settings";
import type { Json } from "@/types/db-schema";
import { Session } from "@supabase/supabase-js";

export async function createClient() {
	const cookieStore = await cookies();

	const supabaseUrl =
		process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
	const supabaseAnonKey =
		process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
	if (!supabaseUrl || !supabaseAnonKey) {
		console.error(
			"Supabase env vars are missing. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (or SUPABASE_URL and SUPABASE_ANON_KEY) in your Vercel project."
		);
		throw new Error("Supabase configuration missing");
	}

	return createServerClient<Database>(supabaseUrl, supabaseAnonKey, {
		cookies: {
			getAll() {
				return cookieStore.getAll();
			},
			setAll(cookiesToSet) {
				try {
					cookiesToSet.forEach(({ name, value, options }) =>
						cookieStore.set(name, value, options)
					);
				} catch {
					// The `setAll` method was called from a Server Component.
					// This can be ignored if you have middleware refreshing
					// user sessions.
				}
			},
		},
	});

}

export async function getSession(): Promise<Session | null> {
	const supabase = await createClient();
	try {
		const {
			data: { session },
			error,
		} = await supabase.auth.getSession();
		if (error) throw error;
		return session;
	} catch (error) {
		console.error("Failed to get session:", error);
		return null;
	}
}

/**
 * The signed-in auth account, checked with Supabase's auth server once per request. Layouts, pages and
 * actions that each need it share this one answer instead of asking again (each ask is a network trip).
 */
export const getAuthUser = cache(async () => {
	const supabase = await createClient();
	const { data, error } = await supabase.auth.getUser();
	return error ? null : data.user;
});

/** The signed-in person's profile, once per request (see getAuthUser). */
export const getUser = cache(async function getUser(): Promise<Tables<"profiles"> | null> {
	const supabase = await createClient();
	try {
		const user = await getAuthUser();
		if (!user?.id) return null;

		// First try to get existing profile
		const { data, error } = await supabase
			.from("profiles")
			.select("*")
			.eq("id", user.id)
			.single();

		// If profile exists, return it
		if (data && !error) {
			// ── SESSION VALIDATION ──
			// Check if the current device is authorized if tracking is enabled
			const cookieStore = await cookies();
			const deviceId = cookieStore.get("ss_device_id")?.value;
			const settings = data.settings as NonNullable<Tables<"profiles">["settings"]>;

			if (settings && typeof settings === 'object' && 'device_tracking_enabled' in settings && settings.device_tracking_enabled && deviceId) {
				const activeDevices = (data.devices || []) as { id: string }[];
				let isAuthorized = activeDevices.some((d) => d.id === deviceId);

				// A device that has just signed in (Google, magic link, ...) is the user's own: register it
				// instead of treating it as revoked. Revocation only applies to older sessions.
				const signedInAt = user.last_sign_in_at ? new Date(user.last_sign_in_at).getTime() : 0;
				const freshSignIn = Date.now() - signedInAt < 10 * 60 * 1000;
				if (!isAuthorized && (freshSignIn || activeDevices.length === 0)) {
					const userAgent = (await headers()).get("user-agent") || "";
					const updated = registerDevice(data.devices as TrackedDevice[] | null, deviceId, userAgent);
					const { error: regError } = await supabase
						.from("profiles")
						.update({ devices: updated as unknown as Json })
						.eq("id", user.id);
					if (!regError) isAuthorized = true;
				}

				if (!isAuthorized) {
					console.warn(
						`[Auth] Unauthorized device ${deviceId} for user ${user.id}. Session revoked.`
					);
					return null;
				}
			}

			return data as Tables<"profiles">;
		}

		// If profile doesn't exist, create one
		if (error && error.code === "PGRST116") {
			console.log("Profile not found, creating new profile for user:", user.id);

			const { data: newProfile, error: createError } = await supabase
				.from("profiles")
				.insert({
					id: user.id,
					email: user.email,
					first_name: user.user_metadata?.first_name || "",
					last_name: user.user_metadata?.last_name || "",
					user_type: user.user_metadata?.user_type || "survivor",
					is_anonymous: user.user_metadata?.is_anonymous || false,
					anon_username: user.user_metadata?.anon_username || null,
					verification_status: "pending",
					accreditation_files_metadata: "[]",
					profile_image_metadata: "{}",
					verification_notes: null,
					last_verification_check: null,
					settings: {
						device_tracking_enabled: true,
						login_alerts_enabled: true,
						public_profile: true,
						email_notifications: true,
						push_notifications: true,
					},
					created_at: new Date().toISOString(),
					updated_at: new Date().toISOString(),
				})
				.select("*")
				.single();

			if (createError) {
				console.error("Failed to create user profile:", createError);
				return null;
			}

			return newProfile;
		}

		// If it's a different error, throw it
		if (error) throw error;
		return null;
	} catch (error) {
		console.error("Failed to get user profile:", error);
		return null;
	}
});
