import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/app";
import { connections, type Db } from "../src/db";
import {
	type FakeDeployment,
	fakeDeployment,
	fakeNetwork,
} from "./fake-deployment";
import {
	BASE,
	env,
	INITIALIZE,
	MCP_VERSIONS,
	mcpPost,
	mcpRequest,
	rpc,
	warmUp,
} from "./harness";
import { type Call, refresh } from "./oauth";
import { type ConnectFlow, connectFlow } from "./operator";
import {
	connectionRows,
	failingDb,
	freshDb,
	LIVE_CONNECTION_ROWS,
	NO_CONNECTION_ROWS,
	StoreDown,
} from "./support";

let db: Db;
let deployment: FakeDeployment;
let call: Call;
let flow: ConnectFlow;

beforeEach(async () => {
	db = await freshDb();
	deployment = fakeDeployment({ name: "Hope Shelter" });
	const app = createApp({
		env,
		db,
		fetch: deployment.fetch,
		platformOrigin: deployment.origin,
	});
	call = async (req) => app.request(req);
	flow = connectFlow(call, deployment, BASE);
	await warmUp(call);
	return () => db.close();
});

afterEach(() => {
	vi.restoreAllMocks();
});

test.each([
	["/.well-known/oauth-protected-resource", { resource: `${BASE}/mcp` }],
	["/.well-known/oauth-protected-resource/mcp", { resource: `${BASE}/mcp` }],
	[
		"/.well-known/oauth-authorization-server/api/auth",
		{ issuer: `${BASE}/api/auth` },
	],
	// the path-appended form Google documents
	[
		"/api/auth/.well-known/oauth-authorization-server",
		{ issuer: `${BASE}/api/auth`, code_challenge_methods_supported: ["S256"] },
	],
])("serves OAuth metadata at %s", async (path, expected) => {
	const res = await call(new Request(`${BASE}${path}`));

	expect(res.status).toBe(200);
	expect(await res.json()).toMatchObject(expected);
});

const RESOURCE_METADATA = `resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`;

function expectSignInChallenge(res: Response) {
	expect(res.status).toBe(401);
	expect(res.headers.get("www-authenticate")).toMatch(/^Bearer /);
	expect(res.headers.get("www-authenticate")).toContain(RESOURCE_METADATA);
}

test.each([
	["no bearer", undefined],
	["a garbage bearer", "Bearer not-a-token"],
])("/mcp with %s asks the chat app to sign in", async (_, authorization) => {
	expectSignInChallenge(await call(mcpPost(INITIALIZE, authorization)));
});

test("/mcp refuses a browser request from another site before asking it to sign in", async () => {
	const res = await call(
		mcpPost(INITIALIZE, undefined, { origin: "https://evil.example" }),
	);

	expect(res.status).toBe(403);
	expect(res.headers.get("www-authenticate")).toBeNull();
});

test("/mcp serves a signed-in request that names this site as its origin", async () => {
	const bearer = `Bearer ${(await flow.connect()).access_token}`;

	const res = await call(mcpPost(INITIALIZE, bearer, { origin: BASE }));

	expect(res.status).toBe(200);
});

test("a signed-in chat app initializes and lists tools, told whose site it acts on", async () => {
	const { access_token } = await flow.connect();
	const bearer = `Bearer ${access_token}`;

	const init = await call(mcpPost(INITIALIZE, bearer));
	const listed = await call(
		mcpPost({ jsonrpc: "2.0", id: 2, method: "tools/list" }, bearer, {
			"mcp-protocol-version": "2025-06-18",
		}),
	);

	expect(init.status).toBe(200);
	const { result } = await rpc(init);
	expect(result.serverInfo.name).toBe("Better Giving");
	expect(result.instructions).toContain("Hope Shelter");
	expect(listed.status).toBe(200);
	expect(
		(await rpc(listed)).result.tools.map((t: { name: string }) => t.name),
	).toContain("list_campaigns");
});

// Claude shows only an inline PNG or JPEG of 64 to 128px under 10 KB, and
// drops the whole server info past about 16,000 characters.
test("the server info carries an icon Claude can show", async () => {
	const bearer = `Bearer ${(await flow.connect()).access_token}`;

	const { result } = await rpc(await call(mcpPost(INITIALIZE, bearer)));

	const [icon] = result.serverInfo.icons;
	const png = Buffer.from(icon.src.split(",")[1], "base64");
	const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
	expect(icon).toEqual({
		src: expect.stringMatching(/^data:image\/png;base64,/),
		mimeType: "image/png",
		sizes: [`${width}x${height}`],
	});
	expect(png.length).toBeLessThan(10_000);
	expect(width).toBe(height);
	expect(width).toBeGreaterThanOrEqual(64);
	expect(width).toBeLessThanOrEqual(128);
	expect(JSON.stringify(result.serverInfo).length).toBeLessThan(16_000);
});

test("a bearer whose connection row is gone asks the chat app to sign in again, and its refresh fails", async () => {
	const at = await flow.toReturn();
	const tokens = await flow.finish(at);
	const bearer = `Bearer ${tokens.access_token}`;
	const { rows } = await db.execute("SELECT user_id FROM connection");
	await connections(db, env.CONNECTION_KEY_SECRET).delete(
		String(rows[0]?.user_id),
	);

	expectSignInChallenge(await call(mcpPost(INITIALIZE, bearer)));
	const refreshed = await refresh(
		call,
		at.chat.ep,
		at.chat.a.clientId,
		tokens.refresh_token,
	);
	expect(refreshed.status).toBe(400);
	expect(await refreshed.json()).toMatchObject({ error: "invalid_grant" });
});

test("a deploy under another connection-key secret answers 500 and keeps the connection", async () => {
	const bearer = `Bearer ${(await flow.connect()).access_token}`;
	const lines = vi.spyOn(console, "error").mockImplementation(() => {});
	const rotated = createApp({
		env: {
			...env,
			CONNECTION_KEY_SECRET: "another-connection-key-secret-bbbbbbbb",
		},
		db,
		fetch: deployment.fetch,
		platformOrigin: deployment.origin,
	});

	const res = await rotated.request(mcpPost(INITIALIZE, bearer));

	expect(res.status).toBe(500);
	expect(lines.mock.calls).toEqual([
		[
			JSON.stringify({
				kind: "error",
				where: "app",
				errorName: "ConnectionKeySecretMismatch",
			}),
		],
	]);
	expect(await connectionRows(db)).toEqual(LIVE_CONNECTION_ROWS);
	const fixed = await call(mcpPost(INITIALIZE, bearer));
	expect(fixed.status).toBe(200);
	expect((await rpc(fixed)).result.instructions).toContain("Hope Shelter");
});

test("a stored key that can't be decrypted under the right secret drops the connection and refuses its bearer", async () => {
	const bearer = `Bearer ${(await flow.connect()).access_token}`;
	await db.execute("UPDATE connection SET key_ct = key_ct || 'AA'");

	const res = await call(mcpPost(INITIALIZE, bearer));

	expectSignInChallenge(res);
	expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
	expectSignInChallenge(await call(mcpPost(INITIALIZE, bearer)));
});

test("an unknown path is 404", async () => {
	const res = await call(new Request(`${BASE}/nowhere`));

	expect(res.status).toBe(404);
});

const DETAIL = "sentinel-detail-7f3a";

// The whole app, already serving, over a database that fails every statement
// once `fail()` is called.
async function appOverFailingDb() {
	const failing = failingDb(db);
	const app = createApp({
		env,
		db: failing.db,
		fetch: deployment.fetch,
		platformOrigin: deployment.origin,
	});
	await warmUp(async (req) => app.request(req));
	return {
		fail: () => failing.failOn(/./, new StoreDown(DETAIL)),
		request: (req: Request) => app.request(req),
	};
}

test("a thrown error answers 500 with a generic body", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	const app = await appOverFailingDb();
	app.fail();

	const res = await app.request(mcpPost(INITIALIZE, "Bearer some-token"));

	expect(res.status).toBe(500);
	expect(await res.json()).toEqual({ error: "internal_error" });
});

test("a thrown error logs one line naming only the error", async () => {
	const lines = vi.spyOn(console, "error").mockImplementation(() => {});
	const app = await appOverFailingDb();
	app.fail();

	await app.request(mcpPost(INITIALIZE, "Bearer some-token"));

	expect(lines.mock.calls).toEqual([
		[JSON.stringify({ kind: "error", where: "app", errorName: "StoreDown" })],
	]);
});

const LOGO_URL = "https://endow-profiles.s3.amazonaws.com/logos/a.png";
const PNG = new Uint8Array([137, 80, 78, 71]);

const urlOf = (input: Parameters<typeof fetch>[0]) =>
	typeof input === "string"
		? input
		: input instanceof URL
			? input.href
			: input.url;

// The whole app with the logo host answering from here and every other host
// the fake deployment's: an unknown host fails like a DNS miss, so nothing
// leaves the process.
function appWithLogoHost(platform: FakeDeployment) {
	const logoFetches: string[] = [];
	const network = fakeNetwork(platform);
	const logoHostFetch: typeof fetch = async (input, init) => {
		const url = urlOf(input);
		if (new URL(url).hostname !== new URL(LOGO_URL).hostname)
			return network(input, init);
		logoFetches.push(url);
		return new Response(PNG, { headers: { "content-type": "image/png" } });
	};
	const app = createApp({
		env,
		db,
		fetch: logoHostFetch,
		platformOrigin: platform.origin,
	});
	return { logoFetches, request: async (req: Request) => app.request(req) };
}

test("a logo list_nonprofits rewrites is served from its rewritten path, fetched from the logo host", async () => {
	const platform = fakeDeployment({ name: "Hope Shelter", platform: true });
	platform.setMemberships([
		{ id: "1", name: "Hope Shelter", current: true },
		{ id: "2", name: "Harbor", current: false, logo_url: LOGO_URL },
	]);
	const { logoFetches, request } = appWithLogoHost(platform);
	await warmUp(request);
	const bearer = `Bearer ${(await connectFlow(request, platform, BASE).connect()).access_token}`;

	const listed = await rpc(
		await request(
			mcpRequest(MCP_VERSIONS[0], bearer, "tools/call", {
				name: "list_nonprofits",
				arguments: {},
			}),
		),
	);
	const drawn = listed.result.structuredContent.data[1].logo_url;
	expect(drawn.startsWith(`${BASE}/logo/`)).toBe(true);
	expect(logoFetches).toEqual([]);

	const res = await request(new Request(drawn));

	expect(res.status).toBe(200);
	expect(res.headers.get("content-type")).toBe("image/png");
	expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
	expect(logoFetches).toEqual([LOGO_URL]);
});

test("serves the logo route: a ref it did not sign is a 404 and nothing is fetched", async () => {
	const fetcher = vi.fn(deployment.fetch);
	const app = createApp({
		env,
		db,
		fetch: fetcher,
		platformOrigin: deployment.origin,
	});
	await warmUp(async (req) => app.request(req));
	fetcher.mockClear();

	const res = await app.request(new Request(`${BASE}/logo/garbage`));

	expect(res.status).toBe(404);
	expect(await res.json()).toEqual({ error: "not_found" });
	expect(fetcher).not.toHaveBeenCalled();
});
