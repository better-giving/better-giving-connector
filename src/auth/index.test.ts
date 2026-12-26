import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
	type FakeDeployment,
	fakeDeployment,
	hang,
} from "../../test/fake-deployment";
import { BASE, env, INITIALIZE, mcpPost } from "../../test/harness";
import {
	type Authorization,
	type AuthorizationOptions,
	authorization,
	type Call,
	CHATGPT_CALLBACK_REDIRECT_URI,
	CHATGPT_REDIRECT_URI,
	discover,
	type Endpoints,
	exchangeCode,
	GEMINI_REDIRECT_URI,
	GEMINI_SIBLING_REDIRECT_URIS,
	openAuthorization,
	REDIRECT_URI,
	type Registration,
	redirectTarget,
	refresh,
	registerClient,
	type Tokens,
} from "../../test/oauth";
import {
	advance,
	connectionRows,
	countRows,
	DAY,
	failingDb,
	freshDb,
	LIVE_CONNECTION_ROWS,
	MINUTE,
	NO_CONNECTION_ROWS,
	StoreDown,
	seedDeadUsers,
} from "../../test/support";
import {
	type CampaignDrafts,
	type Connections,
	campaignDrafts,
	connections,
	type Db,
} from "../db";
import {
	type DeploymentClient,
	deploymentClient,
	KeyRefused,
} from "../deployment";
import type { Origin } from "../deployment/origin";
import { Secret } from "../secret";
import { storedToken } from "./connection-plugin";
import { type AuthFacade, createAuth, LoginRequestRefused } from "./index";
import { OFFLINE_ACCESS_SCOPE, READ_ONLY_SCOPE } from "./scopes";
import {
	ACCESS_TOKEN_EXPIRES_IN,
	RATE_LIMIT_RETENTION,
} from "./token-lifetimes";

let db: Db;
let store: Connections;
let drafts: CampaignDrafts;
let auth: AuthFacade;
let call: Call;
let ep: Endpoints;
let deployment: FakeDeployment;
let deploymentApi: DeploymentClient;

beforeEach(async () => {
	db = await freshDb();
	store = connections(db, env.CONNECTION_KEY_SECRET);
	deployment = fakeDeployment();
	deploymentApi = deploymentClient({ fetch: deployment.fetch });
	drafts = campaignDrafts(db);
	auth = createAuth({
		db,
		connections: store,
		drafts,
		env,
		client: deploymentApi,
	});
	call = (req) => auth.handler(req);
	ep = await discover(call, BASE);
	return () => db.close();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

// Silences the console; returns a reader of every call as [method, ...args].
function captureConsole() {
	const methods = ["log", "info", "warn", "error", "debug"] as const;
	const spies = methods.map(
		(m) => [m, vi.spyOn(console, m).mockImplementation(() => {})] as const,
	);
	return () =>
		spies.flatMap(([m, spy]) => spy.mock.calls.map((args) => [m, ...args]));
}

test("serves metadata naming /mcp as the resource and an open registration endpoint", async () => {
	const pathInserted = await call(
		new Request(`${BASE}/.well-known/oauth-protected-resource/mcp`),
	);

	expect(await pathInserted.json()).toMatchObject({ resource: `${BASE}/mcp` });
	expect(ep).toEqual({
		resource: `${BASE}/mcp`,
		authorization: `${BASE}/api/auth/oauth2/authorize`,
		token: `${BASE}/api/auth/oauth2/token`,
		registration: `${BASE}/api/auth/oauth2/register`,
		scopes: expect.any(Array),
	});
});

test("authorization-server metadata offers offline_access and read_only as its scopes and no OpenID Connect", async () => {
	const as = await call(
		new Request(`${BASE}/.well-known/oauth-authorization-server/api/auth`),
	);
	const openid = await call(
		new Request(`${BASE}/api/auth/.well-known/openid-configuration`),
	);

	expect(ep.scopes).toEqual([OFFLINE_ACCESS_SCOPE, READ_ONLY_SCOPE]);
	expect(await as.json()).not.toHaveProperty("userinfo_endpoint");
	expect(openid.status).toBe(404);
});

test("protected-resource metadata offers read_only, leaving offline_access to the authorization server", async () => {
	const prm = await call(
		new Request(`${BASE}/.well-known/oauth-protected-resource/mcp`),
	);

	expect(await prm.json()).toMatchObject({
		scopes_supported: [READ_ONLY_SCOPE],
	});
});

test("a public client registers itself with no session", async () => {
	const client = await registerClient(call, ep);

	expect(client).toMatchObject({
		token_endpoint_auth_method: "none",
		redirect_uris: [REDIRECT_URI],
	});
	expect(client.client_id).toMatch(/\S/);
	expect(client.client_secret).toBeUndefined();
});

function registration(...redirectUris: string[]): Request {
	return new Request(ep.registration, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			redirect_uris: redirectUris,
			token_endpoint_auth_method: "none",
			// oauth-provider refuses http redirects for web clients on its own;
			// native leaves a loopback refusal to the allowlist
			application_type: "native",
		}),
	});
}

test.each([
	REDIRECT_URI,
	CHATGPT_REDIRECT_URI,
	CHATGPT_CALLBACK_REDIRECT_URI,
	GEMINI_REDIRECT_URI,
	`${GEMINI_REDIRECT_URI}-app_connect_better_giving`,
])("registration accepts %s", async (uri) => {
	const res = await call(registration(uri));

	expect(res.status).toBe(201);
});

test.each([
	"https://evil.example/cb",
	"https://claude.ai/api/mcp/auth_callback/../../evil",
	"https://claude.ai.evil.example/api/mcp/auth_callback",
	"https://chatgpt.com/connector/oauth/a/b",
	"https://chatgpt.com/connector_platform_oauth_redirect?next=https://evil.example",
	"http://evil.example/callback",
	"http://localhost:3118/callback",
	"http://127.0.0.1:53682/any/path",
	// any Google Cloud project can own a /r/<project id> callback
	"https://oauth-redirect.googleusercontent.com/r/some-google-project",
	"https://oauth-redirect.googleusercontent.com/r/user-bound-custom-mcp-1",
	"https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-",
	"https://evil.googleusercontent.com/r/user_bound_custom-mcp-1",
	"https://oauth-redirect.googleusercontent.com.evil.example/r/user_bound_custom-mcp-1",
	`${GEMINI_REDIRECT_URI}/evil`,
	`${GEMINI_REDIRECT_URI}/../some-google-project`,
	`${GEMINI_REDIRECT_URI}%2F..%2Fsome-google-project`,
	`${GEMINI_REDIRECT_URI}?next=https://evil.example`,
	`${GEMINI_REDIRECT_URI}#evil`,
	...GEMINI_SIBLING_REDIRECT_URIS,
])("registration refuses %s", async (uri) => {
	await expectCallbackRefused(registration(uri));
});

async function expectCallbackRefused(req: Request) {
	const res = await call(req);

	expect(res.status).toBe(400);
	expect(await res.json()).toMatchObject({
		error: "invalid_redirect_uri",
		error_description: "redirect_uris must be an allowed callback",
	});
}

test.each([
	"https://evil.example/cb",
	"https://oauth-redirect-test.googleusercontent.com/r/some-google-project",
])("registration refuses Gemini's callback beside %s", async (other) => {
	await expectCallbackRefused(registration(GEMINI_REDIRECT_URI, other));
});

test("registration refuses Gemini's other five callbacks without the one its codes go to", async () => {
	await expectCallbackRefused(
		registration(REDIRECT_URI, ...GEMINI_SIBLING_REDIRECT_URIS),
	);
});

type SecretMethod = "client_secret_basic" | "client_secret_post";

// Gemini's registration: six callbacks, no client_name, and a client secret
async function registerGemini(
	method: SecretMethod = "client_secret_basic",
): Promise<Registration> {
	const res = await call(
		new Request(ep.registration, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				redirect_uris: [GEMINI_REDIRECT_URI, ...GEMINI_SIBLING_REDIRECT_URIS],
				token_endpoint_auth_method: method,
				grant_types: ["authorization_code", "refresh_token"],
				response_types: ["code"],
			}),
		}),
	);
	if (res.status !== 201) {
		throw new Error(`registration failed: ${res.status} ${await res.text()}`);
	}
	return (await res.json()) as Registration;
}

// `call`, with the client's secret added to each token request
const withSecret =
	(client: Registration, method: SecretMethod): Call =>
	async (req) => {
		const secret = client.client_secret ?? "";
		const body = new URLSearchParams(await req.text());
		const headers = new Headers(req.headers);
		if (method === "client_secret_post") {
			body.set("client_secret", secret);
		} else {
			body.delete("client_id");
			headers.set(
				"authorization",
				`Basic ${btoa(`${client.client_id}:${secret}`)}`,
			);
		}
		return call(new Request(req.url, { method: "POST", headers, body }));
	};

test.each(["client_secret_basic", "client_secret_post"] as const)(
	"Gemini registers with %s, signs in and refreshes",
	async (method) => {
		const client = await registerGemini(method);
		const { a, back } = await connect(
			ORIGIN,
			{ redirectUri: GEMINI_REDIRECT_URI },
			KEY,
			client.client_id,
		);
		const code = back.searchParams.get("code") ?? "";
		const gemini = withSecret(client, method);

		const exchanged = await exchangeCode(gemini, ep, a, code);
		const tokens = (await exchanged.json()) as Tokens;
		const refreshed = await refresh(
			gemini,
			ep,
			client.client_id,
			tokens.refresh_token,
		);
		const renewed = (await refreshed.json()) as Tokens;

		expect(back.origin + back.pathname).toBe(GEMINI_REDIRECT_URI);
		expect(exchanged.status).toBe(200);
		expect(tokens.scope).toBe(OFFLINE_ACCESS_SCOPE);
		expect(refreshed.status).toBe(200);
		expect(
			await auth.authenticateMcp(mcpRequest(`Bearer ${renewed.access_token}`)),
		).toMatchObject({ readOnly: false });
	},
);

async function connectedGemini() {
	const client = await registerGemini("client_secret_post");
	const gemini = withSecret(client, "client_secret_post");
	const { a, back } = await connect(
		ORIGIN,
		{ redirectUri: GEMINI_REDIRECT_URI },
		KEY,
		client.client_id,
	);
	const code = back.searchParams.get("code") ?? "";
	const tokens = (await (
		await exchangeCode(gemini, ep, a, code)
	).json()) as Tokens;
	const renew = (token: string, via = gemini) =>
		refresh(via, ep, client.client_id, token);
	return { client, tokens, renew };
}

test("Gemini stays connected when it renews again with the token it already used", async () => {
	const { tokens, renew } = await connectedGemini();
	const first = (await (await renew(tokens.refresh_token)).json()) as Tokens;
	advance(MINUTE);

	const again = await renew(tokens.refresh_token);

	expect(again.status).toBe(200);
	const second = (await again.json()) as Tokens;
	for (const { access_token } of [first, second]) {
		expect(
			await auth.authenticateMcp(mcpRequest(`Bearer ${access_token}`)),
		).not.toBeNull();
	}
	expect((await renew(first.refresh_token)).status).toBe(200);
	expect((await renew(second.refresh_token)).status).toBe(200);
});

test("Gemini stays connected on the token it started with until 90 days pass without a refresh", async () => {
	const { tokens, renew } = await connectedGemini();
	await renew(tokens.refresh_token);

	for (const day of [60, 120]) {
		advance(60 * DAY);
		expect((await renew(tokens.refresh_token)).status, `day ${day}`).toBe(200);
	}
	advance(91 * DAY);
	await expectInvalidGrant(await renew(tokens.refresh_token));
});

// oauth-provider's own check, pinned: a replaced token of Gemini's may be made
// live again only because it is useless without the secret.
test("Gemini's used token is refused without the client's secret, and the connection stays", async () => {
	const { tokens, renew } = await connectedGemini();
	const next = (await (await renew(tokens.refresh_token)).json()) as Tokens;
	advance(MINUTE);

	const res = await renew(tokens.refresh_token, call);

	expect(await res.json()).toMatchObject({ error: "invalid_client" });
	expect((await renew(next.refresh_token)).status).toBe(200);
});

test("Gemini revoking its refresh token ends the connection, even after it renewed twice with one token", async () => {
	const { client, tokens, renew } = await connectedGemini();
	await renew(tokens.refresh_token);
	advance(MINUTE);
	const last = (await (await renew(tokens.refresh_token)).json()) as Tokens;

	const res = await revokeVia(
		withSecret(client, "client_secret_post"),
		client.client_id,
		last.refresh_token,
	);

	expect(res.status).toBe(200);
	expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
});

test("a code issued to Gemini is refused without the client's secret", async () => {
	const client = await registerGemini();
	const { a, back } = await connect(
		ORIGIN,
		{ redirectUri: GEMINI_REDIRECT_URI },
		KEY,
		client.client_id,
	);

	const res = await exchangeCode(
		call,
		ep,
		a,
		back.searchParams.get("code") ?? "",
	);

	expect(res.status).toBe(400);
	expect(await res.json()).toMatchObject({ error: "invalid_client" });
});

test.each(GEMINI_SIBLING_REDIRECT_URIS)(
	"authorize refuses %s though Gemini registered it",
	async (redirectUri) => {
		const client = await registerGemini();
		const { login } = await startAuthorization(
			{ redirectUri },
			client.client_id,
		);

		expect(login.origin + login.pathname).toBe(`${BASE}/api/auth/error`);
		expect(login.searchParams.get("error")).toBe("invalid_redirect");
	},
);

test("authorize refuses a redirect outside the chat apps' callbacks even when the client registered it", async () => {
	const client = await registerClient(call, ep);
	const evil = "https://evil.example/cb";
	// a client stored before the allowlist existed
	await db.execute({
		sql: 'UPDATE "oauthClient" SET "redirectUris" = ? WHERE "clientId" = ?',
		args: [JSON.stringify([evil]), client.client_id],
	});
	const url = new URL(authorization(ep, client.client_id).url);
	url.searchParams.set("redirect_uri", evil);

	const res = await call(
		new Request(url, {
			headers: { accept: "text/html", "sec-fetch-mode": "navigate" },
		}),
	);

	const target = redirectTarget(res, url.href);
	expect(target.origin + target.pathname).toBe(`${BASE}/api/auth/error`);
	expect(target.searchParams.get("error")).toBe("invalid_redirect");
});

// `post` sends the authorize parameters as a form body, which oauth-provider
// reads in place of the query
type Opening = AuthorizationOptions & { post?: boolean };

async function postAuthorization(a: Authorization): Promise<URL> {
	const url = new URL(a.url);
	const res = await call(
		new Request(url.origin + url.pathname, {
			method: "POST",
			headers: {
				accept: "text/html",
				"content-type": "application/x-www-form-urlencoded",
				"sec-fetch-mode": "navigate",
			},
			body: url.searchParams,
		}),
	);
	return redirectTarget(res, a.url);
}

async function startAuthorization(
	options?: Opening,
	clientId?: string,
): Promise<{ a: Authorization; login: URL }> {
	const id =
		clientId ??
		(await registerClient(call, ep, options?.redirectUri)).client_id;
	const a = authorization(ep, id, options);
	const open = options?.post
		? postAuthorization
		: (a: Authorization) => openAuthorization(call, a);
	return { a, login: await open(a) };
}

test.each([
	[REDIRECT_URI, "claude"],
	[CHATGPT_REDIRECT_URI, "chatgpt"],
	[CHATGPT_CALLBACK_REDIRECT_URI, "chatgpt"],
	[GEMINI_REDIRECT_URI, "gemini"],
] as const)(
	"authorize to %s with no session sends the browser to /connect with a request readLoginRequest accepts as %s",
	async (redirectUri, client) => {
		const { login } = await startAuthorization({ redirectUri });

		expect(login.origin + login.pathname).toBe(`${BASE}/connect`);
		expect(await auth.readLoginRequest(login)).toEqual({
			oauthQuery: login.search.slice(1),
			readOnly: false,
			client,
		});
	},
);

test.each([
	["offline_access read_only", true],
	["offline_access", false],
	[undefined, false],
])(
	"readLoginRequest reads a request for scope %s as readOnly %s",
	async (scope, readOnly) => {
		const { login } = await startAuthorization(
			scope === undefined ? {} : { scope },
		);

		expect(await auth.readLoginRequest(login)).toMatchObject({ readOnly });
	},
);

test("readLoginRequest refuses a tampered request", async () => {
	const { login } = await startAuthorization();
	const tampered = new URL(login);
	tampered.searchParams.set("redirect_uri", "https://attacker.example/cb");

	expect(await auth.readLoginRequest(tampered)).toBeNull();
});

const ORIGIN = "https://give.example.org" as Origin;
const KEY = "bgk_live_sentinel_51c0";

async function connect(
	origin = ORIGIN,
	options?: Opening,
	key = KEY,
	clientId?: string,
) {
	const { a, login } = await startAuthorization(options, clientId);
	const request = await auth.readLoginRequest(login);
	if (!request) throw new Error("login request refused");
	const res = await auth.completeConnection({
		oauthQuery: request.oauthQuery,
		origin,
		orgName: "Example Org",
		actions: null,
		key: new Secret(key),
	});
	return { a, res, back: redirectTarget(res, `${BASE}/connect/return`) };
}

test.each([REDIRECT_URI, CHATGPT_REDIRECT_URI, CHATGPT_CALLBACK_REDIRECT_URI])(
	"completeConnection resumes the authorization to %s with a code",
	async (redirectUri) => {
		const { a, back } = await connect(ORIGIN, { redirectUri });

		expect(back.origin + back.pathname).toBe(redirectUri);
		expect(back.searchParams.get("state")).toBe(a.state);
		expect(back.searchParams.get("code")).toMatch(/\S/);
	},
);

async function connectedClient(
	origin = ORIGIN,
	options?: Opening,
	key = KEY,
	clientId?: string,
): Promise<{ clientId: string; tokens: Tokens }> {
	const { a, back } = await connect(origin, options, key, clientId);
	const res = await exchangeCode(
		call,
		ep,
		a,
		back.searchParams.get("code") ?? "",
	);
	if (res.status !== 200)
		throw new Error(`token: ${res.status} ${await res.text()}`);
	return { clientId: a.clientId, tokens: (await res.json()) as Tokens };
}

type Connected = Awaited<ReturnType<typeof connectedClient>>;

const tokensFor = async (...args: Parameters<typeof connectedClient>) =>
	(await connectedClient(...args)).tokens;

// a client as registered before read_only existed, allowed offline_access alone
async function clientWithoutReadOnly(): Promise<string> {
	const client = await registerClient(call, ep);
	await db.execute({
		sql: 'UPDATE "oauthClient" SET "scopes" = ? WHERE "clientId" = ?',
		args: [JSON.stringify([OFFLINE_ACCESS_SCOPE]), client.client_id],
	});
	return client.client_id;
}

test.each([
	[`${OFFLINE_ACCESS_SCOPE} ${READ_ONLY_SCOPE}`, true],
	[OFFLINE_ACCESS_SCOPE, false],
])(
	"a client registered before read_only existed connects asking for %s, readOnly %s",
	async (scope, readOnly) => {
		const clientId = await clientWithoutReadOnly();

		const { tokens } = await connectedClient(ORIGIN, { scope }, KEY, clientId);

		expect(
			await auth.authenticateMcp(mcpRequest(`Bearer ${tokens.access_token}`)),
		).toMatchObject({ readOnly });
	},
);

test("an authorize POSTed with no scope connects with full access", async () => {
	const { tokens } = await connectedClient(ORIGIN, { post: true });

	expect(
		await auth.authenticateMcp(mcpRequest(`Bearer ${tokens.access_token}`)),
	).toMatchObject({ readOnly: false });
});

test("a client registered before read_only existed connects read-only by POSTing authorize for offline_access read_only", async () => {
	const clientId = await clientWithoutReadOnly();

	const { tokens } = await connectedClient(
		ORIGIN,
		{ scope: `${OFFLINE_ACCESS_SCOPE} ${READ_ONLY_SCOPE}`, post: true },
		KEY,
		clientId,
	);

	expect(
		await auth.authenticateMcp(mcpRequest(`Bearer ${tokens.access_token}`)),
	).toMatchObject({ readOnly: true });
});

test("the code and its PKCE verifier yield an access token and a refresh token", async () => {
	const tokens = await tokensFor();

	expect(tokens.token_type.toLowerCase()).toBe("bearer");
	expect(tokens.access_token).toMatch(/\S/);
	expect(tokens.refresh_token).toMatch(/\S/);
});

test.each([
	["Claude's request", () => ({ scope: "offline_access" })],
	[
		"ChatGPT's request",
		() => ({ scope: ep.scopes.join(" "), redirectUri: CHATGPT_REDIRECT_URI }),
	],
	["a request with no scope", () => ({})],
])("%s yields a refresh token", async (_, options) => {
	const tokens = await tokensFor(ORIGIN, options());

	expect(tokens.refresh_token).toMatch(/\S/);
});

test("a code sent to ChatGPT's per-connection callback exchanges for tokens", async () => {
	const tokens = await tokensFor(ORIGIN, {
		redirectUri: CHATGPT_CALLBACK_REDIRECT_URI,
	});

	expect(tokens.access_token).toMatch(/\S/);
});

test("a code exchanged with another redirect_uri than it was issued for is refused", async () => {
	const { a, back } = await connect();

	const res = await exchangeCode(
		call,
		ep,
		a,
		back.searchParams.get("code") ?? "",
		{ redirectUri: CHATGPT_REDIRECT_URI },
	);

	await expectInvalidGrant(res);
});

test("the code without the right PKCE verifier yields nothing", async () => {
	const { a, back } = await connect();
	const wrong = { ...a, verifier: "x".repeat(43) };

	const res = await exchangeCode(
		call,
		ep,
		wrong,
		back.searchParams.get("code") ?? "",
	);

	expect(res.status).toBe(401);
	expect(await res.json()).not.toHaveProperty("access_token");
});

const mcpRequest = (authorization?: string) =>
	mcpPost(INITIALIZE, authorization);

test("authenticateMcp resolves a bearer to the user whose connection it was issued for", async () => {
	const tokens = await tokensFor();

	const who = await auth.authenticateMcp(
		mcpRequest(`Bearer ${tokens.access_token}`),
	);

	const connection = await store.get(who?.userId ?? "");
	expect(connection?.origin).toBe(ORIGIN);
});

test.each([
	["offline_access read_only", true],
	["offline_access", false],
	[undefined, false],
])(
	"authenticateMcp reads a token granted scope %s as readOnly %s",
	async (scope, readOnly) => {
		const tokens = await tokensFor(
			ORIGIN,
			scope === undefined ? {} : { scope },
		);

		const who = await auth.authenticateMcp(
			mcpRequest(`Bearer ${tokens.access_token}`),
		);

		expect(who).toMatchObject({ userId: expect.any(String), readOnly });
	},
);

test.each([
	[GEMINI_REDIRECT_URI, "gemini"],
	["https://claude.ai/api/mcp/auth_callback", "claude"],
	["https://chatgpt.com/connector/oauth/abc123", "chatgpt"],
])(
	"authenticateMcp names the chat app a token was issued to by its callback %s",
	async (redirectUri, client) => {
		const tokens = await tokensFor(ORIGIN, { redirectUri });

		const who = await auth.authenticateMcp(
			mcpRequest(`Bearer ${tokens.access_token}`),
		);

		expect(who?.client).toBe(client);
	},
);

test.each([
	["no Authorization header", undefined],
	["a garbage bearer", "Bearer not-a-token"],
	["a Basic credential", "Basic dXNlcjpwYXNz"],
])("authenticateMcp refuses %s", async (_, header) => {
	await tokensFor();

	expect(await auth.authenticateMcp(mcpRequest(header))).toBeNull();
});

test("authenticateMcp refuses an expired access token", async () => {
	const tokens = await tokensFor();
	expect(tokens.expires_in).toBe(ACCESS_TOKEN_EXPIRES_IN);
	advance((tokens.expires_in + 1) * 1000);

	const who = await auth.authenticateMcp(
		mcpRequest(`Bearer ${tokens.access_token}`),
	);

	expect(who).toBeNull();
});

test("a token issued without a resource is read as /mcp's", async () => {
	const tokens = await tokensFor(ORIGIN, { resource: null });

	const who = await auth.authenticateMcp(
		mcpRequest(`Bearer ${tokens.access_token}`),
	);

	expect((await store.get(who?.userId ?? ""))?.origin).toBe(ORIGIN);
});

test("authenticateMcp refuses a token issued for another resource", async () => {
	const tokens = await tokensFor(ORIGIN, {
		resource: `${BASE}/api/auth/oauth2/userinfo`,
	});

	expect(
		await auth.authenticateMcp(mcpRequest(`Bearer ${tokens.access_token}`)),
	).toBeNull();
});

test("authenticateMcp refuses a JWT-shaped bearer", async () => {
	await tokensFor();
	const jwtShaped = [
		{ alg: "RS256", typ: "JWT", kid: "k" },
		{ sub: "someone", aud: `${BASE}/mcp` },
	]
		.map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
		.concat("c2ln")
		.join(".");

	expect(
		await auth.authenticateMcp(mcpRequest(`Bearer ${jwtShaped}`)),
	).toBeNull();
});

async function refreshed(tokens: Tokens, clientId: string): Promise<Tokens> {
	const res = await refresh(call, ep, clientId, tokens.refresh_token);
	if (res.status !== 200)
		throw new Error(`refresh: ${res.status} ${await res.text()}`);
	return res.json() as Promise<Tokens>;
}

// RFC 6749 §5.2: the answer a chat app reads as "sign in again"
async function expectInvalidGrant(res: Response) {
	expect(res.status).toBe(400);
	expect(await res.json()).toMatchObject({ error: "invalid_grant" });
}

test("a refresh token unused for 89 days still refreshes", async () => {
	const { clientId, tokens } = await connectedClient();
	advance(89 * DAY);

	const res = await refresh(call, ep, clientId, tokens.refresh_token);

	expect(res.status).toBe(200);
});

test("a refresh token unused for 91 days is refused", async () => {
	const { clientId, tokens } = await connectedClient();
	advance(91 * DAY);

	const res = await refresh(call, ep, clientId, tokens.refresh_token);

	await expectInvalidGrant(res);
});

test("a refresh token yields a new access token that /mcp accepts", async () => {
	const { clientId, tokens } = await connectedClient();
	const first = await auth.authenticateMcp(
		mcpRequest(`Bearer ${tokens.access_token}`),
	);

	const next = await refreshed(tokens, clientId);

	expect(next.access_token).not.toBe(tokens.access_token);
	expect(
		await auth.authenticateMcp(mcpRequest(`Bearer ${next.access_token}`)),
	).toEqual(first);
});

test("a refresh that names no scope keeps the read_only grant", async () => {
	const { clientId, tokens } = await connectedClient(ORIGIN, {
		scope: `${OFFLINE_ACCESS_SCOPE} ${READ_ONLY_SCOPE}`,
	});

	const next = await refreshed(tokens, clientId);

	expect(next.scope.split(" ")).toContain(READ_ONLY_SCOPE);
	expect(
		await auth.authenticateMcp(mcpRequest(`Bearer ${next.access_token}`)),
	).toMatchObject({ readOnly: true });
});

const refreshForScope = (
	clientId: string,
	tokens: Tokens,
	scope: string,
	grant = "refresh_token",
) =>
	call(
		new Request(ep.token, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: grant,
				refresh_token: tokens.refresh_token,
				client_id: clientId,
				resource: ep.resource,
				scope,
			}),
		}),
	);

test.each(["refresh_token", " refresh_token"])(
	"a refresh can't shed read_only by asking for offline_access alone (grant %j), and logs why",
	async (grant) => {
		const { clientId, tokens } = await connectedClient(ORIGIN, {
			scope: `${OFFLINE_ACCESS_SCOPE} ${READ_ONLY_SCOPE}`,
		});
		const lines = captureConsole();

		const res = await refreshForScope(
			clientId,
			tokens,
			OFFLINE_ACCESS_SCOPE,
			grant,
		);

		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({ error: "invalid_scope" });
		expect(await refreshTokenRow(tokens.refresh_token)).toMatchObject({
			revoked: null,
		});
		expect(lines()).toEqual([
			[
				"log",
				JSON.stringify({ kind: "refresh_refused", reason: "invalid_scope" }),
			],
		]);
	},
);

test("a full-access refresh that names offline_access still refreshes", async () => {
	const { clientId, tokens } = await connectedClient(ORIGIN, {
		scope: OFFLINE_ACCESS_SCOPE,
	});

	const res = await refreshForScope(clientId, tokens, OFFLINE_ACCESS_SCOPE);

	expect(res.status).toBe(200);
});

async function refreshTokenRow(token: string) {
	const { rows } = await db.execute({
		sql: 'SELECT "revoked" FROM "oauthRefreshToken" WHERE "token" = ?',
		args: [storedToken(token)],
	});
	return rows[0];
}

test("a refresh answers with the refresh token it stored and revokes the one it was given", async () => {
	const { clientId, tokens } = await connectedClient();

	const next = await refreshed(tokens, clientId);

	expect(next.refresh_token).not.toBe(tokens.refresh_token);
	expect(await refreshTokenRow(next.refresh_token)).toMatchObject({
		revoked: null,
	});
	const old = await refreshTokenRow(tokens.refresh_token);
	expect(old).toBeDefined();
	expect(old?.revoked).not.toBeNull();
});

test.each([
	["Claude", REDIRECT_URI],
	["ChatGPT", CHATGPT_REDIRECT_URI],
	["a Gemini client that holds no secret", GEMINI_REDIRECT_URI],
])(
	"%s renewing with a token replaced over 30 seconds ago loses the connection's tokens",
	async (_, redirectUri) => {
		const { clientId, tokens } = await connectedClient(ORIGIN, { redirectUri });
		await refreshed(tokens, clientId);
		// past refreshTokenReuseInterval, which replays the first answer to a
		// chat app retrying a lost response
		advance(MINUTE);

		await expectInvalidGrant(
			await refresh(call, ep, clientId, tokens.refresh_token),
		);

		expect(await tokenRows()).toEqual({ refresh: [], access: [] });
	},
);

const refusals: [string, (c: Connected) => Promise<unknown>][] = [
	[
		"unknown_token",
		({ clientId }) => refresh(call, ep, clientId, "no-such-token"),
	],
	[
		"expired",
		({ clientId, tokens }) => {
			advance(91 * DAY);
			return refresh(call, ep, clientId, tokens.refresh_token);
		},
	],
	[
		"replaced_token",
		async ({ clientId, tokens }) => {
			await refreshed(tokens, clientId);
			advance(MINUTE);
			return refresh(call, ep, clientId, tokens.refresh_token);
		},
	],
	[
		"connection_ended",
		async ({ clientId, tokens }) => {
			await db.execute({
				sql: 'UPDATE "session" SET "expiresAt" = ?',
				args: [new Date(0).toISOString()],
			});
			return refresh(call, ep, clientId, tokens.refresh_token);
		},
	],
	[
		"invalid_scope",
		({ clientId, tokens }) => refreshForScope(clientId, tokens, "admin"),
	],
];

test.each(refusals)(
	"a refresh refused as %s logs that reason and nothing else",
	async (reason, act) => {
		const connected = await connectedClient();
		const lines = captureConsole();

		await act(connected);

		expect(lines()).toEqual([
			["log", JSON.stringify({ kind: "refresh_refused", reason })],
		]);
	},
);

test("a chat app that keeps refreshing stays connected past a month", async () => {
	let { clientId, tokens } = await connectedClient();

	// six refreshes, six days apart
	for (let i = 0; i < 6; i++) {
		advance(6 * DAY);
		tokens = await refreshed(tokens, clientId);
	}

	expect(
		await auth.authenticateMcp(mcpRequest(`Bearer ${tokens.access_token}`)),
	).not.toBeNull();
});

// Refreshes every 80 days, so the refresh token never lapses, until the
// connection's session (a year) is a day past its end.
async function refreshedPastTheYear() {
	let { clientId, tokens } = await connectedClient();
	for (let day = 80; day <= 320; day += 80) {
		advance(80 * DAY);
		tokens = await refreshed(tokens, clientId);
	}
	advance(46 * DAY);
	return { clientId, tokens };
}

test("a refresh after the connection's year is up is refused with invalid_grant", async () => {
	const { clientId, tokens } = await refreshedPastTheYear();

	const res = await refresh(call, ep, clientId, tokens.refresh_token);

	await expectInvalidGrant(res);
});

async function tokenRows() {
	const read = async (table: string) =>
		(await db.execute(`SELECT * FROM "${table}" ORDER BY "id"`)).rows.map(
			(row) => ({ ...row }),
		);
	return {
		refresh: await read("oauthRefreshToken"),
		access: await read("oauthAccessToken"),
	};
}

test("a refresh refused because the year is up revokes, rotates and issues nothing", async () => {
	const { clientId, tokens } = await refreshedPastTheYear();
	const before = await tokenRows();

	await expectInvalidGrant(
		await refresh(call, ep, clientId, tokens.refresh_token),
	);

	expect(await tokenRows()).toEqual(before);
	expect(await refreshTokenRow(tokens.refresh_token)).toMatchObject({
		revoked: null,
	});
});

test("after dropConnection the bearer and refresh token are refused and the row is gone", async () => {
	const { clientId, tokens } = await connectedClient();
	const bearer = mcpRequest(`Bearer ${tokens.access_token}`);
	const who = await auth.authenticateMcp(bearer);
	if (!who) throw new Error("bearer refused before the drop");

	// every table the connection touched holds a row, so an empty one is a delete
	expect(await connectionRows(db)).toEqual(LIVE_CONNECTION_ROWS);

	await auth.dropConnection(who.userId);

	expect(await auth.authenticateMcp(bearer)).toBeNull();
	await expectInvalidGrant(
		await refresh(call, ep, clientId, tokens.refresh_token),
	);
	expect(await store.get(who.userId)).toBeNull();
	expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
});

const draftOf = (userId: string, campaignId = "c1") => ({
	userId,
	origin: ORIGIN,
	campaignId,
	baseVersion: "3",
	settings: { goal: { amount: "10.00", currency: "USD" } },
	page: null,
	pageKind: null,
});

test("dropConnection deletes the user's campaign drafts and keeps another user's", async () => {
	const dropped = await connectedUser();
	const kept = await connectedUser();
	await drafts.put(draftOf(dropped, "c1"), null);
	await drafts.put(draftOf(dropped, "c2"), null);
	await drafts.put(draftOf(kept), null);

	await auth.dropConnection(dropped);

	expect(await drafts.get(draftOf(dropped, "c1"))).toBeNull();
	expect(await drafts.get(draftOf(dropped, "c2"))).toBeNull();
	expect(await drafts.get(draftOf(kept))).not.toBeNull();
});

test("a dropConnection whose draft delete fails leaves the rest to the next sweep", async () => {
	const userId = await connectedUser();
	await drafts.put(draftOf(userId), null);
	vi.spyOn(drafts, "deleteForUser").mockRejectedValueOnce(
		new StoreDown("store down"),
	);

	await expect(auth.dropConnection(userId)).rejects.toThrow(StoreDown);
	expect(await countRows(db, "user")).toBe(1);
	advance(61 * MINUTE);
	const swept = await auth.sweep();

	expect(swept.connections).toBe(1);
	expect(await drafts.get(draftOf(userId))).toBeNull();
	expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
});

test("two connections' tokens resolve to their own connections", async () => {
	const other = "https://other.example.org" as Origin;
	const first = await tokensFor(ORIGIN);
	const second = await tokensFor(other);

	const origins = await Promise.all(
		[first, second].map(async (t) => {
			const who = await auth.authenticateMcp(
				mcpRequest(`Bearer ${t.access_token}`),
			);
			return (await store.get(who?.userId ?? ""))?.origin;
		}),
	);

	expect(origins).toEqual([ORIGIN, other]);
});

test("completeConnection hands the browser no cookie, so its next authorization asks for an address again", async () => {
	const { res } = await connect();
	const client = await registerClient(call, ep);
	const next = authorization(ep, client.client_id);

	const browser = await call(
		new Request(next.url, {
			headers: {
				accept: "text/html",
				"sec-fetch-mode": "navigate",
				cookie: res.headers
					.getSetCookie()
					.map((c) => c.split(";")[0])
					.join("; "),
			},
		}),
	);

	expect(res.headers.getSetCookie()).toEqual([]);
	expect(redirectTarget(browser, next.url).pathname).toBe("/connect");
});

test("completeConnection refuses an expired login request and creates nothing", async () => {
	const { login } = await startAuthorization();
	const request = await auth.readLoginRequest(login);
	advance(11 * MINUTE);

	const outcome = auth.completeConnection({
		oauthQuery: request?.oauthQuery ?? "",
		origin: ORIGIN,
		orgName: "Example Org",
		actions: null,
		key: new Secret(KEY),
	});

	await expect(outcome).rejects.toBeInstanceOf(LoginRequestRefused);
	expect(await countRows(db, "connection")).toBe(0);
});

// An auth facade over the same database whose statements matching `failing`
// reject with a message that must not reach a log.
function authFailingOn(failing: RegExp): AuthFacade {
	const broken = failingDb(db);
	broken.failOn(failing, new StoreDown("store down: secret-7f3a"));
	return createAuth({
		db: broken.db,
		connections: store,
		drafts: campaignDrafts(broken.db),
		env,
		client: deploymentApi,
	});
}

test("better-auth's own log lines reach only log.ts, by error name with no message", async () => {
	const { clientId, tokens } = await connectedClient();
	// oauth-provider logs this failure and still answers the refresh
	const broken = authFailingOn(
		/^update "oauthRefreshToken" set "rotationReplayResponse"/,
	);
	const lines = captureConsole();

	const res = await refresh(
		(req) => broken.handler(req),
		ep,
		clientId,
		tokens.refresh_token,
	);

	expect(res.status).toBe(200);
	expect(lines()).toEqual([
		["error", '{"kind":"error","where":"auth","errorName":"StoreDown"}'],
	]);
});

test("an unexpected failure inside better-auth rejects the handler and writes nothing to the console", async () => {
	const broken = authFailingOn(/^insert into "oauthClient"/);
	const lines = captureConsole();

	const outcome = registerClient((req) => broken.handler(req), ep);

	await expect(outcome).rejects.toBeInstanceOf(StoreDown);
	expect(lines()).toEqual([]);
});

test("a store blip during oauth-provider's startup seed is caught, not an unhandled rejection, and the next request recovers", async () => {
	const unhandled: unknown[] = [];
	const onUnhandled = (reason: unknown) => unhandled.push(reason);
	process.on("unhandledRejection", onUnhandled);
	try {
		// A network-style failure on the seed's first read of oauthResource, not
		// the "no such table" the seed swallows on its own, and with a message
		// that must not reach a log.
		const broken = failingDb(db);
		broken.failOn(
			/from "oauthResource"/,
			new StoreDown("store down: secret-9c2e"),
		);
		const lines = captureConsole();

		const brokenAuth = createAuth({
			db: broken.db,
			connections: store,
			drafts: campaignDrafts(broken.db),
			env,
			client: deploymentApi,
		});

		// Wait for the rejected seed to settle either way: the watcher logs it by
		// name, or, unhandled, it reaches the process listener. Only then are the
		// two assertions below meaningful independently of each other.
		await vi.waitFor(() =>
			expect([...lines(), ...unhandled].length).toBeGreaterThan(0),
		);
		expect(unhandled).toEqual([]);
		expect(lines()).toContainEqual([
			"error",
			'{"kind":"error","where":"auth","errorName":"StoreDown"}',
		]);

		// The store answers again: the next request rebuilds and recovers.
		broken.heal();
		const res = await brokenAuth.handler(
			new Request(`${BASE}/.well-known/oauth-authorization-server/api/auth`),
		);

		expect(res.status).toBe(200);
		expect(JSON.stringify(lines())).not.toContain("secret-9c2e");
	} finally {
		process.off("unhandledRejection", onUnhandled);
	}
});

test("a finished connection stores a placeholder account and the session token itself", async () => {
	await connect();
	const { rows: users } = await db.execute(
		`SELECT "name", "email" FROM "user"`,
	);
	expect(users).toHaveLength(1);
	const email = String(users[0]?.email);
	expect(users[0]?.name).toBe("Better Giving connection");
	expect(email).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@connection\.invalid$/,
	);

	const { rows: sessions } = await db.execute(
		`SELECT "token", "ipAddress", "userAgent" FROM "session"`,
	);
	expect(sessions).toHaveLength(1);
	const token = String(sessions[0]?.token);
	// generateId(32): the credential itself. A SHA-256 column is base64url and longer.
	expect(token).toMatch(/^[A-Za-z0-9]{32}$/);
	expect(sessions[0]?.userAgent).toBe("");
	// A header-less sign-in request. This runtime's IP helper substitutes
	// 127.0.0.1; production stores an empty address. Neither is an operator IP.
	expect(["", "127.0.0.1"]).toContain(sessions[0]?.ipAddress);

	const res = await call(
		new Request(`${BASE}/api/auth/get-session`, {
			headers: { cookie: await signedSessionCookie(token) },
		}),
	);
	expect(res.status).toBe(200);
	expect(await res.json()).toMatchObject({ user: { email } });
});

async function signedSessionCookie(token: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(env.BETTER_AUTH_SECRET),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const mac = await crypto.subtle.sign(
		"HMAC",
		key,
		new TextEncoder().encode(token),
	);
	const signature = btoa(String.fromCharCode(...new Uint8Array(mac)));
	const value = encodeURIComponent(`${token}.${signature}`);
	return `__Secure-better-auth.session_token=${value}`;
}

test("registration stores one bucket per address, and one bucket per IPv6 /64", async () => {
	const register = (address: string) =>
		call(
			new Request(ep.registration, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"cf-connecting-ip": address,
				},
				body: JSON.stringify({
					redirect_uris: [REDIRECT_URI],
					token_endpoint_auth_method: "none",
				}),
			}),
		);
	const keys = async () => {
		const { rows } = await db.execute(`SELECT "key", "count" FROM "rateLimit"`);
		return new Map(rows.map((row) => [String(row.key), Number(row.count)]));
	};
	const bucket = (address: string) => `${address}|/oauth2/register`;
	const v6 = "2001:0db8:0001:0002:0000:0000:0000:0000";

	expect((await register("203.0.113.7")).status).toBeLessThan(300);
	expect((await register("203.0.113.8")).status).toBeLessThan(300);
	expect((await register("2001:db8:1:2::10")).status).toBeLessThan(300);
	expect((await register("2001:db8:1:2::20")).status).toBeLessThan(300);
	expect((await register("2001:db8:1:3::10")).status).toBeLessThan(300);

	const stored = await keys();
	expect(stored.get(bucket("203.0.113.7"))).toBe(1);
	expect(stored.get(bucket("203.0.113.8"))).toBe(1);
	expect(stored.get(bucket(v6))).toBe(2);
	expect(stored.get(bucket("2001:0db8:0001:0003:0000:0000:0000:0000"))).toBe(1);
});

test("registration counts the address Cloudflare saw, not one the client forwarded", async () => {
	const res = await call(
		new Request(ep.registration, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"cf-connecting-ip": "203.0.113.7",
				"x-forwarded-for": "198.51.100.9",
			},
			body: JSON.stringify({
				redirect_uris: [REDIRECT_URI],
				token_endpoint_auth_method: "none",
			}),
		}),
	);
	expect(res.status).toBeLessThan(300);

	const { rows } = await db.execute(
		`SELECT "key" FROM "rateLimit" WHERE "key" LIKE '%|/oauth2/register'`,
	);
	expect(rows.map((row) => String(row.key))).toEqual([
		"203.0.113.7|/oauth2/register",
	]);
});

test("open registration answers 429 past sixty a minute from one address", async () => {
	const register = () =>
		call(
			new Request(ep.registration, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"cf-connecting-ip": "203.0.113.7",
				},
				body: JSON.stringify({
					redirect_uris: [REDIRECT_URI],
					token_endpoint_auth_method: "none",
				}),
			}),
		);
	const statuses: number[] = [];
	for (let i = 0; i < 61; i++) statuses.push((await register()).status);

	expect(statuses.slice(0, 60).every((s) => s < 300)).toBe(true);
	expect(statuses[60]).toBe(429);
});

test("a resume that ends without a code undoes the connection and passes the error redirect on", async () => {
	const { a, login } = await startAuthorization();
	await db.execute({
		sql: 'UPDATE "oauthClient" SET disabled = 1 WHERE "clientId" = ?',
		args: [a.clientId],
	});

	const res = await auth.completeConnection({
		oauthQuery: login.search.slice(1),
		origin: ORIGIN,
		orgName: "Example Org",
		actions: null,
		key: new Secret(KEY),
	});

	expect(redirectTarget(res, BASE).searchParams.get("code")).toBeNull();
	expect(await countRows(db, "connection")).toBe(0);
	expect(await countRows(db, "user")).toBe(0);
});

test("a failure after the user is created undoes the connection and rethrows", async () => {
	const lost = new Error("write landed, answer lost");
	const flaky: Connections = {
		...store,
		async insert(r) {
			await store.insert(r);
			throw lost;
		},
	};
	const flakyAuth = createAuth({
		db,
		connections: flaky,
		drafts,
		env,
		client: deploymentApi,
	});
	const client = await registerClient(call, ep);
	const login = await openAuthorization(
		call,
		authorization(ep, client.client_id),
	);

	const outcome = flakyAuth.completeConnection({
		oauthQuery: login.search.slice(1),
		origin: ORIGIN,
		orgName: "Example Org",
		actions: null,
		key: new Secret(KEY),
	});

	await expect(outcome).rejects.toBe(lost);
	expect(await countRows(db, "connection")).toBe(0);
	expect(await countRows(db, "user")).toBe(0);
});

async function issuer(): Promise<string> {
	const res = await call(
		new Request(`${BASE}/.well-known/oauth-authorization-server/api/auth`),
	);
	return String(((await res.json()) as { issuer: unknown }).issuer);
}

const countConnectionRows = () =>
	Promise.all(["user", "session", "connection"].map((t) => countRows(db, t)));

test("denyConnection answers the client's redirect_uri with access_denied, its state and the issuer, and creates nothing", async () => {
	// one live connection, so an unchanged count is a read that moves
	await connect();
	const before = await countConnectionRows();
	expect(before).toEqual([1, 1, 1]);
	const { a, login } = await startAuthorization();

	const res = await auth.denyConnection(login.search.slice(1));

	const back = redirectTarget(res, `${BASE}/connect`);
	expect(back.origin + back.pathname).toBe(REDIRECT_URI);
	expect(back.searchParams.get("error")).toBe("access_denied");
	expect(back.searchParams.get("state")).toBe(a.state);
	expect(back.searchParams.get("iss")).toBe(await issuer());
	expect(back.searchParams.get("code")).toBeNull();
	expect(await countConnectionRows()).toEqual(before);
});

test("denyConnection refuses a tampered login request", async () => {
	const { login } = await startAuthorization();
	const tampered = new URL(login);
	tampered.searchParams.set("redirect_uri", "https://attacker.example/cb");

	const outcome = auth.denyConnection(tampered.search.slice(1));

	await expect(outcome).rejects.toBeInstanceOf(LoginRequestRefused);
});

test("denyConnection refuses an expired login request", async () => {
	const { login } = await startAuthorization();
	advance(11 * MINUTE);

	const outcome = auth.denyConnection(login.search.slice(1));

	await expect(outcome).rejects.toBeInstanceOf(LoginRequestRefused);
});

async function connectedUser(key = KEY): Promise<string> {
	const tokens = await tokensFor(ORIGIN, undefined, key);
	const who = await auth.authenticateMcp(
		mcpRequest(`Bearer ${tokens.access_token}`),
	);
	if (!who) throw new Error("bearer refused");
	return who.userId;
}

test("sweep drops a connection whose refresh token has expired, row and user", async () => {
	const userId = await connectedUser();
	advance(91 * DAY);

	const swept = await auth.sweep();

	expect(swept.connections).toBe(1);
	expect(await store.get(userId)).toBeNull();
	expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
});

test("sweep keeps going past a user whose drop throws, so that user can't jam every night", async () => {
	const stuck = await connectedUser();
	const next = await connectedUser();
	advance(91 * DAY);
	const original = store.delete.bind(store);
	vi.spyOn(store, "delete").mockImplementation(async (userId) => {
		if (userId === stuck) throw new TypeError("store down");
		return original(userId);
	});
	const errors = vi.spyOn(console, "error").mockImplementation(() => {});

	const swept = await auth.sweep();

	expect(swept.connections).toBe(1);
	expect(await store.get(next)).toBeNull();
	expect(errors.mock.calls.map((c) => JSON.parse(String(c[0])))).toContainEqual(
		{ kind: "error", where: "sweep", errorName: "TypeError" },
	);
});

test("sweep drops a connection whose year is up though its refresh token is alive", async () => {
	await refreshedPastTheYear();

	const swept = await auth.sweep();

	expect(swept.connections).toBe(1);
	expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
});

test("sweep finishes a drop that failed after deleting the row, so its refresh is refused", async () => {
	const { clientId, tokens } = await connectedClient();
	const who = await auth.authenticateMcp(
		mcpRequest(`Bearer ${tokens.access_token}`),
	);
	// dropConnection's first step, the rest lost to a store failure
	await store.delete(who?.userId ?? "");
	advance(61 * MINUTE);

	const swept = await auth.sweep();

	expect(swept.connections).toBe(1);
	expect(await countRows(db, "user")).toBe(0);
	await expectInvalidGrant(
		await refresh(call, ep, clientId, tokens.refresh_token),
	);
});

test("sweep keeps a connection whose refresh token is alive after its access token expired", async () => {
	const userId = await connectedUser();
	advance(89 * DAY);

	const swept = await auth.sweep();

	expect(swept.connections).toBe(0);
	expect((await store.get(userId))?.origin).toBe(ORIGIN);
});

test("sweep keeps a connection under an hour old whose code is not yet exchanged", async () => {
	await connect();
	advance(59 * MINUTE);

	const swept = await auth.sweep();

	expect(swept.connections).toBe(0);
	expect(await countRows(db, "connection")).toBe(1);
});

test("sweep drops a connection over an hour old that never exchanged its code", async () => {
	await connect();
	advance(61 * MINUTE);

	const swept = await auth.sweep();

	expect(swept.connections).toBe(1);
	expect(await countRows(db, "connection")).toBe(0);
});

async function replayOf(token: string) {
	const { rows } = await db.execute({
		sql: `SELECT "rotationReplayResponse" AS response, "rotatedAt" AS rotatedAt, "rotationReplayExpiresAt" AS expiresAt
			FROM "oauthRefreshToken" WHERE "token" = ?`,
		args: [storedToken(token)],
	});
	return rows[0];
}

test("a retried refresh inside the reuse window replays the previous answer, and the sweep clears that copy once the window has passed", async () => {
	advance(0);
	const { clientId, tokens } = await connectedClient();
	const next = await refreshed(tokens, clientId);
	const stored = await replayOf(tokens.refresh_token);
	const response = stored?.response;
	const expiresAt = new Date(String(stored?.expiresAt)).getTime();

	expect(typeof response).toBe("string");
	expect(String(response).length).toBeGreaterThan(0);
	expect(expiresAt - new Date(String(stored?.rotatedAt)).getTime()).toBe(
		30_000,
	);

	await auth.sweep();
	expect((await replayOf(tokens.refresh_token))?.response).toBe(response);
	const replay = await refresh(call, ep, clientId, tokens.refresh_token);
	expect(replay.status).toBe(200);
	expect(await replay.json()).toMatchObject({
		access_token: next.access_token,
		refresh_token: next.refresh_token,
	});

	advance(expiresAt - Date.now());
	await auth.sweep();
	expect((await replayOf(tokens.refresh_token))?.response).toBe(response);

	advance(1);
	await auth.sweep();
	expect((await replayOf(tokens.refresh_token))?.response).toBeNull();
	expect(await refreshTokenRow(tokens.refresh_token)).toBeDefined();
});

async function idsIn(
	table: "rateLimit" | "verification" | "oauthClientAssertion",
) {
	const { rows } = await db.execute(
		`SELECT "id" FROM "${table}" ORDER BY "id"`,
	);
	return rows.map((row) => String(row.id));
}

async function insertRateLimit(id: string, lastRequest: number) {
	await db.execute({
		sql: `INSERT INTO "rateLimit" ("id", "key", "count", "lastRequest") VALUES (?1, ?2, 1, ?3)`,
		args: [id, `203.0.113.8|${id}`, lastRequest],
	});
}

async function insertVerification(id: string, expiresAt: string) {
	const at = new Date(expiresAt).toISOString();
	await db.execute({
		sql: `INSERT INTO "verification" ("id", "identifier", "value", "expiresAt", "createdAt", "updatedAt")
			VALUES (?1, ?1, '{}', ?2, ?2, ?2)`,
		args: [id, at],
	});
}

async function insertClientAssertion(id: string, expiresAt: string) {
	await db.execute({
		sql: `INSERT INTO "oauthClientAssertion" ("id", "expiresAt") VALUES (?1, ?2)`,
		args: [id, expiresAt],
	});
}

test("sweep deletes rate-limit rows past their retention and expired verification rows", async () => {
	advance(0);
	// discover(), in beforeEach, already counted a request
	await db.execute(`DELETE FROM "rateLimit"`);
	await db.execute(`DELETE FROM "verification"`);
	const now = Date.now();
	const retentionMs = RATE_LIMIT_RETENTION * 1000;
	await insertRateLimit("edge", now - retentionMs);
	await insertRateLimit("fresh", now - retentionMs + 1);
	await insertRateLimit("stale", now - retentionMs - 1);
	await insertVerification("due", new Date(now).toISOString());
	await insertVerification("expired", new Date(now - MINUTE).toISOString());
	await insertVerification("live", new Date(now + 10 * MINUTE).toISOString());

	const swept = await auth.sweep();

	expect(swept).toEqual({ connections: 0, more: false });
	expect(await idsIn("rateLimit")).toEqual(["edge", "fresh"]);
	expect(await idsIn("verification")).toEqual(["due", "live"]);
});

test("sweep deletes expired client-assertion rows and keeps one that has not expired", async () => {
	advance(0);
	const now = Date.now();
	await insertClientAssertion("due", new Date(now).toISOString());
	await insertClientAssertion("expired", new Date(now - 1000).toISOString());
	await insertClientAssertion("live", new Date(now + MINUTE).toISOString());

	await auth.sweep();

	expect(await idsIn("oauthClientAssertion")).toEqual(["due", "live"]);
});

test("sweep drops an expired connection and the stale rows in the same call", async () => {
	await connectedUser();
	advance(91 * DAY);
	const now = Date.now();
	const retentionMs = RATE_LIMIT_RETENTION * 1000;
	await insertRateLimit("fresh", now);
	await insertRateLimit("stale", now - retentionMs - 1);
	await insertVerification("expired", new Date(now - MINUTE).toISOString());
	await insertVerification("live", new Date(now + MINUTE).toISOString());

	const swept = await auth.sweep();

	expect(swept.connections).toBe(1);
	expect(await countRows(db, "connection")).toBe(0);
	expect(await countRows(db, "oauthClient")).toBe(1);
	expect(await idsIn("rateLimit")).toEqual(["fresh"]);
	expect(await idsIn("verification")).toEqual(["live"]);
});

test("a registered client outlives every sweep, so a chat app reusing it a year on reaches /connect", async () => {
	const client = await registerClient(call, ep, CHATGPT_REDIRECT_URI);
	advance(400 * DAY);
	await auth.sweep();

	const login = await openAuthorization(
		call,
		authorization(ep, client.client_id, { redirectUri: CHATGPT_REDIRECT_URI }),
	);

	expect(login.origin + login.pathname).toBe(`${BASE}/connect`);
});

test("one sweep drops at most 500 connections and says there are more, the next takes the rest", async () => {
	await seedDeadUsers(db, 501);

	const first = await auth.sweep();
	const second = await auth.sweep();

	expect(first).toEqual({ connections: 500, more: true });
	expect(second).toEqual({ connections: 1, more: false });
});

// --- dropping tells the deployment ------------------------------------------------

const DISCONNECT_PATH = "/connector/v1/disconnect";

/** A key the fake deployment minted and still accepts. */
const liveKey = async () =>
	(
		await deploymentApi.exchange(deployment.origin, deployment.mintCode())
	).key.reveal();

const disconnectsSent = () =>
	deployment.calls
		.filter((c) => c.path === DISCONNECT_PATH)
		.map(({ method, host, authorization }) => ({
			method,
			host,
			authorization,
		}));

const keyAccepted = (key: string) =>
	deploymentApi.call(
		{ origin: ORIGIN, key: new Secret(key) },
		"campaigns.list",
		{},
	);

test("a drop tells the deployment at the row's origin to revoke the connection's key, while the row is still there", async () => {
	const key = await liveKey();
	const userId = await connectedUser(key);
	await keyAccepted(key);
	const rowWhenTold: (string | null)[] = [];
	deployment.intercept(async (req) => {
		if (new URL(req.url).pathname === DISCONNECT_PATH)
			rowWhenTold.push((await store.get(userId))?.origin ?? null);
		return undefined;
	});

	await auth.dropConnection(userId);

	expect(disconnectsSent()).toEqual([
		{ method: "POST", host: deployment.host, authorization: `Bearer ${key}` },
	]);
	expect(rowWhenTold).toEqual([ORIGIN]);
	await expect(keyAccepted(key)).rejects.toBeInstanceOf(KeyRefused);
	expect(await store.get(userId)).toBeNull();
});

const disconnectFailures: [
	string,
	string,
	(userId: string) => void,
	(() => Promise<void>)?,
][] = [
	[
		"answers 503",
		"Unreachable",
		() =>
			deployment.intercept((req) =>
				new URL(req.url).pathname === DISCONNECT_PATH
					? new Response("down", { status: 503 })
					: undefined,
			),
	],
	[
		"never answers",
		"Unreachable",
		() => {
			deployment.intercept(hang);
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		},
		async () => {
			await vi.waitFor(() => expect(disconnectsSent()).toHaveLength(1));
			await vi.advanceTimersByTimeAsync(5_000);
		},
	],
	[
		"can't be read from the store",
		"StoreDown",
		(userId) => {
			const read = store.get.bind(store);
			vi.spyOn(store, "get").mockImplementation(async (id) => {
				if (id === userId) throw new StoreDown(`store down: ${KEY}`);
				return read(id);
			});
		},
	],
];

test.each(disconnectFailures)(
	"a drop whose disconnect %s still ends the connection and logs only the error's name",
	async (_, errorName, arrange, settle) => {
		const { clientId, tokens } = await connectedClient();
		const bearer = mcpRequest(`Bearer ${tokens.access_token}`);
		const userId = (await auth.authenticateMcp(bearer))?.userId ?? "";
		const { rows } = await db.execute("SELECT key_ct FROM connection");
		const sealed = String(rows[0]?.key_ct);
		arrange(userId);
		const lines = captureConsole();

		const drop = auth.dropConnection(userId);
		await settle?.();
		await drop;

		const written = JSON.stringify(lines());
		expect(written).not.toContain(KEY);
		expect(written).not.toContain(sealed);
		expect(lines()).toEqual([
			[
				"error",
				`{"kind":"error","where":"disconnect","errorName":"${errorName}"}`,
			],
		]);
		expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
		expect(await auth.authenticateMcp(bearer)).toBeNull();
		await expectInvalidGrant(
			await refresh(call, ep, clientId, tokens.refresh_token),
		);
	},
);

test.each([
	[
		"a resume that ends without a code",
		async (clientId: string) => {
			await db.execute({
				sql: 'UPDATE "oauthClient" SET disabled = 1 WHERE "clientId" = ?',
				args: [clientId],
			});
			return auth;
		},
	],
	[
		"a failure after the row is written",
		async () => {
			const flaky: Connections = {
				...store,
				async insert(r) {
					await store.insert(r);
					throw new StoreDown("write landed, answer lost");
				},
			};
			return createAuth({
				db,
				connections: flaky,
				drafts,
				env,
				client: deploymentApi,
			});
		},
	],
])("%s revokes the key the deployment just minted", async (_, arrange) => {
	const key = await liveKey();
	const { a, login } = await startAuthorization();
	const completing = await arrange(a.clientId);

	await completing
		.completeConnection({
			oauthQuery: login.search.slice(1),
			origin: ORIGIN,
			orgName: "Example Org",
			actions: null,
			key: new Secret(key),
		})
		.catch(() => {});

	expect(disconnectsSent()).toEqual([
		{ method: "POST", host: deployment.host, authorization: `Bearer ${key}` },
	]);
	await expect(keyAccepted(key)).rejects.toBeInstanceOf(KeyRefused);
	expect(await countRows(db, "connection")).toBe(0);
});

test("sweep tells the deployment of each connection it drops", async () => {
	const key = await liveKey();
	await connectedUser(key);
	advance(91 * DAY);

	const swept = await auth.sweep();

	expect(swept.connections).toBe(1);
	expect(disconnectsSent()).toEqual([
		{ method: "POST", host: deployment.host, authorization: `Bearer ${key}` },
	]);
	await expect(keyAccepted(key)).rejects.toBeInstanceOf(KeyRefused);
});

test("a full sweep batch whose deployments all hang finishes inside the cron's budget, every connection dropped", async ({
	signal,
}) => {
	await seedDeadUsers(db, 500);
	for (let i = 1; i <= 500; i++) {
		await store.insert({
			userId: `u${i}`,
			origin: ORIGIN,
			orgName: "Example Org",
			actions: null,
			key: new Secret(`${KEY}_${i}`),
		});
	}
	deployment.intercept(hang);
	captureConsole();
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	let swept: { connections: number; more: boolean } | undefined;
	const sweeping = auth.sweep().then((s) => {
		swept = s;
	});

	// The row read before each disconnect takes real time, so the clock holds
	// still until a wave is out. vi.waitFor and expect.poll would move it on
	// while they wait.
	const sentOrSwept = async (count: number) => {
		while (disconnectsSent().length < count && !swept && !signal.aborted)
			await new Promise((resolve) => setImmediate(resolve));
	};

	// five at once, each sending to two hung deployments inside the 10 s budget
	await sentOrSwept(5);
	await vi.advanceTimersByTimeAsync(5_000);
	await sentOrSwept(10);
	await vi.advanceTimersByTimeAsync(5_000);
	// the sweep ends here with the clock at 10 s, unless a third wave goes out
	await sentOrSwept(11);

	expect(disconnectsSent()).toHaveLength(10);
	await sweeping;
	expect(swept).toEqual({ connections: 500, more: true });
	expect(await countRows(db, "connection")).toBe(0);
});

test("sweep keeps five disconnects in flight at once, never more", async () => {
	const users = 30;
	await seedDeadUsers(db, users);
	for (let i = 1; i <= users; i++) {
		await store.insert({
			userId: `u${i}`,
			origin: ORIGIN,
			orgName: "Example Org",
			actions: null,
			key: new Secret(`${KEY}_${i}`),
		});
	}
	let inFlight = 0;
	let peak = 0;
	deployment.intercept(async (req) => {
		if (new URL(req.url).pathname !== DISCONNECT_PATH) return undefined;
		inFlight++;
		peak = Math.max(peak, inFlight);
		await new Promise((resolve) => setTimeout(resolve, 20));
		inFlight--;
		return undefined;
	});
	captureConsole();

	const swept = await auth.sweep();

	expect(swept.connections).toBe(users);
	expect(disconnectsSent()).toHaveLength(users);
	expect(peak).toBe(5);
});

// --- a chat app revoking its tokens ------------------------------------------------

// RFC 7009, as a public client sends it
const revokeVia = (
	via: Call,
	clientId: string,
	token: string,
	hint = "refresh_token",
) =>
	via(
		new Request(`${BASE}/api/auth/oauth2/revoke`, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				token,
				client_id: clientId,
				token_type_hint: hint,
			}),
		}),
	);

const revoke = (clientId: string, token: string, hint?: string) =>
	revokeVia(call, clientId, token, hint);

test("revoking the connection's refresh token ends the connection and revokes its key", async () => {
	const key = await liveKey();
	const { clientId, tokens } = await connectedClient(ORIGIN, undefined, key);

	const res = await revoke(clientId, tokens.refresh_token, "refresh_token");

	expect(res.status).toBe(200);
	expect(disconnectsSent()).toEqual([
		{ method: "POST", host: deployment.host, authorization: `Bearer ${key}` },
	]);
	expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
});

test.each([
	[
		"revoking only the access token",
		async (clientId: string, tokens: Tokens) =>
			revoke(clientId, tokens.access_token, "access_token"),
	],
	[
		"another client revoking the refresh token",
		async (_: string, tokens: Tokens) =>
			revoke(
				(await registerClient(call, ep)).client_id,
				tokens.refresh_token,
				"refresh_token",
			),
	],
	[
		"a refresh",
		async (clientId: string, tokens: Tokens) =>
			refresh(call, ep, clientId, tokens.refresh_token),
	],
])("%s leaves the connection and the key alone", async (_, act) => {
	const { clientId, tokens } = await connectedClient();

	expect((await act(clientId, tokens)).status).toBe(200);

	expect(disconnectsSent()).toEqual([]);
	expect(await countRows(db, "connection")).toBe(1);
	expect(await countRows(db, "user")).toBe(1);
});

test("revoking a refresh token rotated out within the reuse grace leaves the connection to the sweep", async () => {
	const { clientId, tokens } = await connectedClient();
	const next = await refreshed(tokens, clientId);

	await revoke(clientId, tokens.refresh_token, "refresh_token");

	expect(disconnectsSent()).toEqual([]);
	expect(await countRows(db, "connection")).toBe(1);
	// oauth-provider's own answer to a replayed token: the whole family goes
	await expectInvalidGrant(
		await refresh(call, ep, clientId, next.refresh_token),
	);
});

test("a store failure while the revoke ends the connection still answers the revoke, logging only the error's name", async () => {
	const { clientId, tokens } = await connectedClient();
	const broken = authFailingOn(/^delete from "oauthConsent"/);
	const lines = captureConsole();

	const res = await revokeVia(
		(req) => broken.handler(req),
		clientId,
		tokens.refresh_token,
	);

	expect(res.status).toBe(200);
	expect(lines()).toEqual([
		["error", '{"kind":"error","where":"auth","errorName":"StoreDown"}'],
	]);
});

test("a revoke refused on its own is left alone: no lookup, no drop", async () => {
	const { tokens } = await connectedClient();
	// a lookup would surface as a logged StoreDown
	const broken = authFailingOn(/^select .* from "oauthRefreshToken"/);
	const lines = captureConsole();

	const res = await revokeVia(
		(req) => broken.handler(req),
		"no-such-client",
		tokens.refresh_token,
	);

	expect(await res.json()).toMatchObject({ error: "invalid_client" });
	expect(lines()).toEqual([]);
	expect(await countRows(db, "connection")).toBe(1);
});
