import { createHash } from "node:crypto";
import {
	getIssuer,
	getOAuthProviderApi,
	getOAuthProviderState,
	type OAuthOptions,
	type Scope,
} from "@better-auth/oauth-provider";
import type { AuthContext, BetterAuthPlugin } from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	createAuthMiddleware,
	isAPIError,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import {
	createDpopReplayStore,
	enforceDpopBinding,
	isDpopBindingError,
	parseAccessTokenAuthorization,
} from "better-auth/oauth2";
import { z } from "zod";
import type { ChatClient } from "../deployment";
import { log, type RefreshRefusal, refreshRefusal } from "../log";
import { chatClientOf } from "./chat-client";
import { areRegistrableRedirectUris } from "./redirect-uris";
import { isReadOnly, OFFLINE_ACCESS_SCOPE, READ_ONLY_SCOPE } from "./scopes";
import { REFRESH_TOKEN_EXPIRES_IN } from "./token-lifetimes";

// oauth-provider's default `storeTokens: "hashed"`
export const storedToken = (token: string) =>
	createHash("sha256").update(token).digest("base64url");

// Where oauth-provider's authorize reads its parameters: the form body of a
// POST to /oauth2/authorize, else the query. Its resume after sign-in
// dispatches with `authorizeSettings` set and reads the query whatever the
// method (`getAuthorizationRequestParameters` in its dist).
function authorizeParameters(ctx: {
	method?: string;
	request?: Request;
}): "body" | "query" {
	const { authorizeSettings } = ctx as {
		authorizeSettings?: { isAuthorize?: boolean };
	};
	const isAuthorize =
		authorizeSettings === undefined || authorizeSettings.isAuthorize === true;
	const method = ctx.method ?? ctx.request?.method;
	return method === "POST" && isAuthorize ? "body" : "query";
}

const MAX_KNOWN_CLIENTS = 1000;

/**
 * Which chat app a token's client is: a CIMD client by its own id, a
 * registered one by its callbacks. A registered client keeps the callbacks it
 * registered with, so its answer is kept in memory.
 */
function chatClients() {
	const known = new Map<string, ChatClient | null>();
	return async (
		clientId: string,
		adapter: Pick<Adapter, "findOne">,
	): Promise<ChatClient | null> => {
		if (clientId.startsWith("https://")) return chatClientOf(clientId, null);
		const seen = known.get(clientId);
		if (seen !== undefined) return seen;
		const row = await adapter.findOne<{ redirectUris?: string[] | null }>({
			model: "oauthClient",
			where: [{ field: "clientId", value: clientId }],
		});
		const found =
			row?.redirectUris
				?.map((uri) => chatClientOf(null, uri))
				.find((client) => client !== null) ?? null;
		if (known.size >= MAX_KNOWN_CLIENTS) known.clear();
		known.set(clientId, found);
		return found;
	};
}

type Adapter = Pick<AuthContext["adapter"], "findOne" | "update">;
type RefreshRow = {
	id: string;
	clientId: string;
	scopes: string[];
	expiresAt: Date;
	revoked?: Date | null;
	rotatedAt?: Date | null;
};

// Trimmed as oauth-provider trims it, or a padded grant would skip the hooks.
const isRefresh = (ctx: { path?: string; body?: Record<string, unknown> }) =>
	ctx.path === "/oauth2/token" &&
	String(ctx.body?.grant_type).trim() === "refresh_token";

/** The refresh grant's answer once the connection's year is up. */
export const CONNECTION_ENDED = "the connection has ended";

// `row` is the refresh token's row as it stood before the refresh:
// oauth-provider deletes it when it answers a replaced token.
function refusalOf(
	row: RefreshRow | null | undefined,
	body: Record<string, unknown> | undefined,
): RefreshRefusal {
	if (body?.error !== "invalid_grant") return refreshRefusal(body?.error);
	if (!row) return "unknown_token";
	if (row.expiresAt < new Date()) return "expired";
	if (row.revoked) return row.rotatedAt ? "replaced_token" : "revoked_token";
	return body.error_description === CONNECTION_ENDED
		? "connection_ended"
		: "other";
}

// Server-only endpoints: never on the HTTP router, callable only as
// `auth.api.*` from this module's facade.
export const connectionPlugin = (opts: {
	provider: OAuthOptions<Scope[]>;
	resource: string;
	/**
	 * Called with the request's token after `/oauth2/revoke` succeeds. The
	 * revoke's answer waits for it, up to the disconnect timeout on the
	 * nonprofit's site.
	 */
	revoked: (token: string) => Promise<void>;
}) => {
	const chatClientFor = chatClients();
	const refreshing = new WeakMap<Request, RefreshRow | null>();

	// Gemini may refresh again with a token it already used, and
	// oauth-provider, past its reuse interval, answers that by deleting the
	// connection's tokens. Google's guide asks for no rotation, and a new expiry
	// on each use (developers.google.com/connected-apps/mcp/oauth);
	// oauth-provider can't turn rotation off, so a replaced token of Gemini's is
	// made live again here and rotates as if new. That gives up spotting a
	// stolen one, which RFC 9700 §4.14.2 asks for public clients only: Gemini's
	// works only with its client secret, so a Gemini client without one keeps
	// the usual rule.
	async function reviveForGemini(row: RefreshRow, adapter: Adapter) {
		if (!row.revoked || !row.rotatedAt || row.expiresAt < new Date())
			return row;
		if ((await chatClientFor(row.clientId, adapter)) !== "gemini") return row;
		const client = await adapter.findOne<{
			tokenEndpointAuthMethod?: string | null;
		}>({
			model: "oauthClient",
			where: [{ field: "clientId", value: row.clientId }],
		});
		if (client?.tokenEndpointAuthMethod === "none") return row;
		const live = {
			revoked: null,
			rotatedAt: null,
			expiresAt: new Date(Date.now() + REFRESH_TOKEN_EXPIRES_IN * 1000),
		};
		await adapter.update({
			model: "oauthRefreshToken",
			where: [{ field: "id", value: row.id }],
			update: live,
		});
		return { ...row, ...live };
	}

	return {
		id: "better-giving-connection",
		// oauth-provider's `validateRedirectUri` guards authorize only; this
		// refuses the client at registration too
		hooks: {
			before: [
				{
					matcher: (ctx) => ctx.path === "/oauth2/register",
					handler: createAuthMiddleware(async (ctx) => {
						if (areRegistrableRedirectUris(ctx.body?.redirect_uris)) return;
						throw new APIError("BAD_REQUEST", {
							error: "invalid_redirect_uri",
							error_description: "redirect_uris must be an allowed callback",
						});
					}),
				},
				{
					matcher: (ctx) => ctx.path === "/oauth2/authorize",
					handler: createAuthMiddleware(async (ctx) => {
						const where = authorizeParameters(ctx);
						const params: Record<string, unknown> = ctx[where] ?? {};
						const scope = params.scope;
						// oauth-provider grants a client's whole capability set to an
						// authorize without `scope`, and every registered client holds
						// read_only; read_only is granted only when asked for
						if (scope === undefined) {
							return {
								context: {
									[where]: { ...params, scope: OFFLINE_ACCESS_SCOPE },
								},
							};
						}
						const clientId = params.client_id;
						if (typeof scope !== "string" || !isReadOnly(scope)) return;
						if (typeof clientId !== "string") return;
						// a client stored before read_only was offered (a CIMD client
						// until its document is fetched again) holds offline_access
						// alone; widening its allowed set to read_only lets it connect
						// asking for every advertised scope. The request is untouched.
						const client = await ctx.context.adapter.findOne<{
							scopes?: string[] | null;
						}>({
							model: "oauthClient",
							where: [{ field: "clientId", value: clientId }],
						});
						if (!client?.scopes || client.scopes.includes(READ_ONLY_SCOPE)) {
							return;
						}
						await ctx.context.adapter.update({
							model: "oauthClient",
							where: [{ field: "clientId", value: clientId }],
							update: { scopes: [...client.scopes, READ_ONLY_SCOPE] },
						});
					}),
				},
				{
					matcher: isRefresh,
					handler: createAuthMiddleware(async (ctx) => {
						const { refresh_token: token, scope } = ctx.body ?? {};
						if (typeof token !== "string" || !ctx.request) return;
						const { adapter } = ctx.context;
						const row = await adapter.findOne<RefreshRow>({
							model: "oauthRefreshToken",
							where: [{ field: "token", value: storedToken(token) }],
						});
						// oauth-provider lets a refresh narrow its scopes, and dropping
						// read_only narrows the scope string while widening the token
						if (
							typeof scope === "string" &&
							!isReadOnly(scope) &&
							row?.scopes.includes(READ_ONLY_SCOPE)
						) {
							log({ kind: "refresh_refused", reason: "invalid_scope" });
							throw new APIError("BAD_REQUEST", {
								error: "invalid_scope",
								error_description: `a refresh must keep ${READ_ONLY_SCOPE}`,
							});
						}
						refreshing.set(
							ctx.request,
							row && (await reviveForGemini(row, adapter)),
						);
					}),
				},
			],
			after: [
				{
					matcher: isRefresh,
					handler: createAuthMiddleware(async (ctx) => {
						const { returned } = ctx.context;
						if (!isAPIError(returned)) return;
						const row = ctx.request && refreshing.get(ctx.request);
						log({
							kind: "refresh_refused",
							reason: refusalOf(row, returned.body),
						});
					}),
				},
				{
					matcher: (ctx) => ctx.path === "/oauth2/revoke",
					handler: createAuthMiddleware(async (ctx) => {
						if (isAPIError(ctx.context.returned)) return;
						const token: unknown = ctx.body?.token;
						if (typeof token === "string") await opts.revoked(token);
					}),
				},
			],
		},
		endpoints: {
			// Signs a connection's user in. The `oauth_query` in the body is what
			// lets oauth-provider's after-hook resume the authorize request once
			// the session cookie is set; its answer replaces this one.
			signInConnection: createAuthEndpoint.serverOnly(
				{
					method: "POST",
					body: z.object({ userId: z.string(), oauth_query: z.string() }),
				},
				async (ctx) => {
					const user = await ctx.context.internalAdapter.findUserById(
						ctx.body.userId,
					);
					if (!user) throw new APIError("NOT_FOUND");
					const session = await ctx.context.internalAdapter.createSession(
						user.id,
					);
					await setSessionCookie(ctx, { session, user });
					return ctx.json(null);
				},
			),
			// The refusal oauth-provider's consent endpoint sends on `accept: false`
			// (RFC 6749 §4.1.2.1, `iss` per RFC 9207), without the session that
			// endpoint demands. oauth-provider's `oauth_query` before-hook has
			// verified the signature and stored the query; authorize had already
			// checked its redirect_uri against the client before signing it.
			denyConnection: createAuthEndpoint.serverOnly(
				{ method: "POST", body: z.object({ oauth_query: z.string() }) },
				async (ctx) => {
					const query = new URLSearchParams(
						(await getOAuthProviderState())?.query,
					);
					const redirectUri = query.get("redirect_uri");
					if (!redirectUri) throw new APIError("BAD_REQUEST");
					const url = new URL(redirectUri);
					url.searchParams.append("error", "access_denied");
					url.searchParams.append("error_description", "User denied access");
					const state = query.get("state");
					if (state) url.searchParams.append("state", state);
					url.searchParams.append("iss", getIssuer(ctx, opts.provider));
					return ctx.json({ url: url.toString() });
				},
			),
			// The resource-server check oauth-provider runs for its own userinfo
			// endpoint, plus the audience: active in the database (so deleting
			// its rows revokes it), sender-bound when DPoP-bound, not issued for
			// another resource.
			verifyMcpAccessToken: createAuthEndpoint.serverOnly(
				{
					method: "POST",
					body: z.object({
						authorization: z.string().optional(),
						dpop: z.string().optional(),
						method: z.string(),
						url: z.string(),
					}),
				},
				async (ctx) => {
					const authorization = parseAccessTokenAuthorization(
						ctx.body.authorization,
					);
					// opaque tokens carry no "."; with the JWT plugin off a dotted bearer
					// is never ours, and oauth-provider's JWT path throws a plain Error
					// (a 500) on one
					if (!authorization || authorization.token.includes(".")) {
						return ctx.json(null);
					}
					const provider = getOAuthProviderApi(ctx, opts.provider);
					try {
						const payload = await provider.requireActiveAccessToken(
							authorization.token,
						);
						await enforceDpopBinding({
							payload,
							authorization,
							proofJwt: ctx.body.dpop,
							method: ctx.body.method,
							url: ctx.body.url,
							replayStore: createDpopReplayStore(ctx.context.internalAdapter),
							proofMaxAgeSeconds: opts.provider.dpop?.proofMaxAgeSeconds,
							signingAlgorithms: opts.provider.dpop?.signingAlgorithms,
						});
						// a token issued without `resource` has no audience; /mcp is this
						// server's only resource, so it is /mcp's
						const audience = [payload.aud ?? []].flat();
						const forMcp =
							audience.length === 0 || audience.includes(opts.resource);
						if (!payload.sub || !forMcp) {
							return ctx.json(null);
						}
						// RFC 7662 `scope`: the space-delimited scopes the token was granted
						const { scope, client_id: clientId } = payload;
						return ctx.json({
							userId: payload.sub,
							readOnly: isReadOnly(typeof scope === "string" ? scope : null),
							client:
								typeof clientId === "string"
									? await chatClientFor(clientId, ctx.context.adapter)
									: null,
						});
					} catch (error) {
						if (isAPIError(error) || isDpopBindingError(error)) {
							return ctx.json(null);
						}
						throw error;
					}
				},
			),
		},
	} satisfies BetterAuthPlugin;
};
