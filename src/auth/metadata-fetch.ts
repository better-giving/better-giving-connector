import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

// How the CIMD plugin fetches a Client ID Metadata Document on Workers.
//
// The plugin asks for `redirect: "error"`, which Workers' fetch refuses
// without the `fetch_redirect_error` compatibility flag. `@better-auth/cimd/node`
// can't stand in: it pins DNS through `https.request`'s `lookup` option,
// which Workers does not implement.
//
// `manual` keeps redirects unfollowed: a 3xx comes back as itself, and the
// plugin accepts only a 200, or a 304 answering its own conditional request.
//
// The plugin's contract asks a transport to resolve DNS once, refuse
// special-use addresses and pin the connection; Workers' fetch can do none of
// that. What bounds it instead is `isCimdClientIdAllowed`, which has already
// limited the URL to Claude's own hosts, matched exactly, before this runs.
export const fetchClientMetadataResource: ClientMetadataResourceFetch = (
	input,
	init,
) => fetch(input, { ...init, redirect: "manual" });
