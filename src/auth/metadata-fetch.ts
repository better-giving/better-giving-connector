import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

// How the CIMD plugin fetches a Client ID Metadata Document on Workers.
//
// The plugin asks for `redirect: "error"`, which Workers' fetch refuses
// without the `fetch_redirect_error` compatibility flag. `@better-auth/cimd/node`
// can't stand in either: it pins DNS through `https.request`'s `lookup`
// option, which Workers does not implement. Either way every Claude sign-in
// failed with "Failed to fetch metadata document".
//
// `manual` keeps redirects unfollowed: a 3xx comes back as itself, and the
// plugin refuses any status but 200. `isCimdClientIdAllowed` has already
// limited the URL to Claude's own hosts before this runs.
export const fetchClientMetadataResource: ClientMetadataResourceFetch = (
	input,
	init,
) => fetch(input, { ...init, redirect: "manual" });
