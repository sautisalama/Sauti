/**
 * Accounts the team assistant never caps: no free-token allowance, longer answers, and images on the team key.
 * More can be added without a deploy through MJENGO_AI_UNCAPPED (comma separated emails).
 */
const UNCAPPED = new Set(
	["oliverwai9na@gmail.com", "oliver@sautisalama.org", ...(process.env.MJENGO_AI_UNCAPPED ?? "").split(",")]
		.map((e) => e.trim().toLowerCase())
		.filter(Boolean),
);

export const isUncapped = (email: string | null | undefined) => !!email && UNCAPPED.has(email.trim().toLowerCase());
