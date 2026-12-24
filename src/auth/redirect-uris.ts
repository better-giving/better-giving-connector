// Google's guide says to allow `/r/*` (developers.google.com/connected-apps/mcp/oauth).
// Don't: `/r/{project ID}` is any Google Cloud project's own callback, so that
// would let any project receive an operator's code. A project ID can't hold an
// underscore, which keeps `user_bound_custom-mcp-` out of a project's reach.
// Google doesn't document that prefix; it is what Gemini's custom apps send.
const GEMINI_CALLBACK =
	"https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-{callback_id}";

// Where an authorization code may be sent: the chat apps' own callbacks, so a
// client an attacker registers can't receive an operator's code.
// Claude (claude.ai web, Desktop, mobile, Cowork):
//   claude.com/docs/connectors/building/authentication
// ChatGPT, stable and per-connection forms:
//   developers.openai.com/apps-sdk/build/auth
// `{callback_id}` matches one path segment, or the rest of one.
export const CHAT_APP_REDIRECT_URIS = [
	"https://claude.ai/api/mcp/auth_callback",
	"https://chatgpt.com/connector_platform_oauth_redirect",
	"https://chatgpt.com/connector/oauth/{callback_id}",
	GEMINI_CALLBACK,
] as const;

// Gemini registers these five in one request with its callback. They may be
// registered beside it, but never receive a code.
const GEMINI_SIBLINGS = [
	"https://oauth-redirect.googleusercontent.com/a/user_bound_custom-mcp-{callback_id}",
	"https://oauth-redirect-sandbox.googleusercontent.com/r/user_bound_custom-mcp-{callback_id}",
	"https://oauth-redirect-sandbox.googleusercontent.com/a/user_bound_custom-mcp-{callback_id}",
	"https://oauth-redirect-test.googleusercontent.com/r/user_bound_custom-mcp-{callback_id}",
	"https://oauth-redirect-test.googleusercontent.com/a/user_bound_custom-mcp-{callback_id}",
];

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const matcher = (uris: readonly string[]) => {
	const patterns = uris.map(
		(uri) =>
			new RegExp(
				`^${uri.split("{callback_id}").map(escapeRegExp).join("[A-Za-z0-9_-]+")}$`,
			),
	);
	return (uri: unknown): boolean =>
		typeof uri === "string" && patterns.some((pattern) => pattern.test(uri));
};

const isGeminiCallback = matcher([GEMINI_CALLBACK]);
const isGeminiSibling = matcher(GEMINI_SIBLINGS);

/** Whether an authorization code may be sent to `uri`. */
export const isAllowedRedirectUri = matcher(CHAT_APP_REDIRECT_URIS);

/** Whether one client may register these `redirect_uris`. */
export const areRegistrableRedirectUris = (uris: unknown): boolean => {
	if (!Array.isArray(uris)) return false;
	const fromGemini = uris.some(isGeminiCallback);
	return uris.every(
		(uri) => isAllowedRedirectUri(uri) || (fromGemini && isGeminiSibling(uri)),
	);
};
