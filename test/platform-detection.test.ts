import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createApp } from "../src/app";
import type { Db } from "../src/db";
import { ACTIONS } from "../src/mcp/actions";
import { LOCAL_TOOLS } from "../src/mcp/local";
import {
	type FakeDeployment,
	fakeDeployment,
	fakeNetwork,
} from "./fake-deployment";
import { BASE, env, MCP_VERSIONS, mcpRequest, rpc, warmUp } from "./harness";
import type { Call } from "./oauth";
import { connectFlow } from "./operator";
import { PLATFORM_TOOLS } from "./platform-hello";
import { advance, freshDb, MINUTE } from "./support";

// Whether a connection is Platform is read from its deployment's hello once per
// connection, not stored on the row: a row written with no platform field still
// gets Platform's tools, and a hello that fails leaves it Standalone.

let db: Db;
let deployment: FakeDeployment;
let call: Call;
let bearer: string;
let rpcId = 0;

async function connect({ platform = true, ownSite = false } = {}) {
	db = await freshDb();
	deployment = fakeDeployment({
		name: "Hope Shelter",
		platform,
		ownSite,
	});
	const app = createApp({
		env,
		db,
		fetch: fakeNetwork(deployment),
		platformOrigin: deployment.origin,
	});
	call = async (req) => app.request(req);
	await warmUp(call);
	bearer = `Bearer ${(await connectFlow(call, deployment, BASE).connect()).access_token}`;
	deployment.calls.length = 0;
}

beforeEach(async () => {
	await connect();
	return () => db.close();
});

afterEach(() => {
	vi.useRealTimers();
});

type Tool = {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
};
type Result = { isError?: boolean; content: { text: string }[] };

const send = (method: string, params?: Record<string, unknown>) =>
	call(mcpRequest(MCP_VERSIONS[0], bearer, method, params, ++rpcId));

const listTools = async (): Promise<Tool[]> =>
	(await rpc(await send("tools/list"))).result.tools;

const toolNamed = async (name: string): Promise<Tool | undefined> =>
	(await listTools()).find((t) => t.name === name);

const tool = async (
	name: string,
	args: Record<string, unknown> = {},
): Promise<Result> =>
	(await rpc(await send("tools/call", { name, arguments: args }))).result;

const hellos = () =>
	deployment.calls.filter((c) => c.path === "/connector/v1/hello");

const formCreates = () =>
	deployment.calls.filter(
		(c) => c.method === "POST" && c.path === "/connector/v1/forms",
	);

const failHello = (answer: () => Response | Promise<Response>) =>
	deployment.intercept((req) =>
		new URL(req.url).pathname === "/connector/v1/hello" ? answer() : undefined,
	);

const answerCatalog = (answer: () => Response) =>
	deployment.intercept((req) =>
		new URL(req.url).pathname === "/connector/v1/content/catalog"
			? answer()
			: undefined,
	);

const problem = (status: number, code: string) =>
	Response.json(
		{ code, status },
		{ status, headers: { "content-type": "application/problem+json" } },
	);

const standalonePhoto = ACTIONS.find(
	(s) => s.tool === "create_photo_upload_link",
);

test("the connection row has no platform column", async () => {
	const { rows } = await db.execute(`PRAGMA table_info("connection")`);

	expect(rows.map((r) => r.name)).not.toContain("platform");
});

test("a row written with no platform field is Platform when its hello says so", async () => {
	const tools = await listTools();
	const photo = tools.find((t) => t.name === "create_photo_upload_link");

	expect(tools.map((t) => t.name).sort()).toEqual([...PLATFORM_TOOLS].sort());
	expect(photo?.description).toContain("campaign's hero photo");
	expect(photo?.inputSchema).toMatchObject({
		properties: {
			target: {
				type: "object",
				properties: { kind: { const: "campaign" } },
				required: ["kind", "id"],
			},
			slot: { const: "hero" },
		},
		required: ["target"],
	});

	await tool("create_form", { name: "Gala" });
	expect(formCreates().at(-1)?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
});

test.each([
	["answers 500", () => new Response("down", { status: 500 })],
	["answers 404", () => new Response("not found", { status: 404 })],
	[
		"throws",
		() => {
			throw new TypeError("fetch failed");
		},
	],
])("a hello that %s leaves the connection Standalone", async (_, answer) => {
	failHello(answer);

	const body = await rpc(await send("tools/list"));

	expect(body).not.toHaveProperty("error");
	const { result } = body;
	const photo = (result.tools as Tool[]).find(
		(t) => t.name === "create_photo_upload_link",
	);
	expect(photo?.description).toBe(standalonePhoto?.description);
	expect(JSON.stringify(photo?.inputSchema)).toContain("donation_page");

	await tool("create_form", { name: "Gala" });
	expect(formCreates().at(-1)?.idempotencyKey).toBeNull();
});

test("hello is asked once for several requests on one connection", async () => {
	await listTools();
	await tool("list_campaigns");
	await tool("create_form", { name: "Gala" });

	expect(hellos()).toHaveLength(1);
});

test("concurrent first requests share one hello", async () => {
	await Promise.all([listTools(), listTools(), tool("list_campaigns")]);

	expect(hellos()).toHaveLength(1);
});

test("a first request that never finishes doesn't hold up the ones after it", async () => {
	failHello(() => new Promise<Response>(() => {}));
	void listTools();
	await vi.waitFor(() => expect(hellos()).toHaveLength(1));
	deployment.intercept(null);

	advance(MINUTE);

	expect(await listTools()).toHaveLength(PLATFORM_TOOLS.length);
});

test("a failed hello is asked again once five minutes have passed", async () => {
	failHello(() => new Response("down", { status: 500 }));
	await listTools();
	deployment.intercept(null);

	advance(4 * MINUTE);
	const meanwhile = await toolNamed("create_photo_upload_link");
	expect(meanwhile?.description).toBe(standalonePhoto?.description);
	expect(hellos()).toHaveLength(1);

	advance(1 * MINUTE + 1);
	const after = await toolNamed("create_photo_upload_link");
	expect(after?.description).toContain("campaign's hero photo");
	expect(hellos()).toHaveLength(2);

	await listTools();
	expect(hellos()).toHaveLength(2);
});

test.each([
	["Platform", true],
	["Standalone", false],
])("a hello answered as %s is not asked again later", async (_, platform) => {
	db.close();
	await connect({ platform });
	await listTools();

	advance(30 * MINUTE);
	await listTools();

	expect(hellos()).toHaveLength(1);
});

// The actions a Platform row written before Platform's writes holds: its reads
// and create_campaign, as its hello listed them then.
const PLATFORM_READS = [
	"campaigns.list",
	"campaigns.get",
	"campaigns.create",
	"donation_page.get",
	"blocks.catalog",
	"forms.list",
	"forms.get",
	"results.summary",
	"donations.list",
	"donors.list",
	"donors.get",
	"recurring.list",
];

test("a Platform row stored with only the read actions is offered the writes its hello now lists", async () => {
	await db.execute({
		sql: "UPDATE connection SET actions = ?",
		args: [JSON.stringify(PLATFORM_READS)],
	});

	const tools = await listTools();
	const photo = tools.find((t) => t.name === "create_photo_upload_link");

	expect(tools.map((t) => t.name).sort()).toEqual([...PLATFORM_TOOLS].sort());
	expect(photo?.description).toContain("campaign's hero photo");
	expect(photo?.inputSchema).toMatchObject({
		properties: { slot: { const: "hero" } },
	});
	await tool("create_form", { name: "Gala" });
	expect(formCreates().at(-1)?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
});

test("a failed hello keeps the actions the row stored", async () => {
	await db.execute({
		sql: "UPDATE connection SET actions = ?",
		args: [JSON.stringify(PLATFORM_READS)],
	});
	failHello(() => new Response("down", { status: 500 }));

	const names = (await listTools()).map((t) => t.name);

	expect(names).toContain("create_campaign");
	expect(names).not.toContain("create_form");
	// and the connector's own: get_profile, recommend_campaign_presets and the
	// eight widget tools whose actions the row holds
	expect(names).toHaveLength(PLATFORM_READS.length + 2 + 8);
});

// A nonprofit whose own site better.giving hosts: hello and the list of
// nonprofits are Platform's, and the site answers the rest.
const ownSiteTools = [
	...ACTIONS.filter(
		(s) =>
			s.tool !== "update_campaign_blocks" &&
			s.tool !== "update_donation_page_blocks" &&
			s.tool !== "get_block_catalog",
	).map((s) => s.tool),
	...LOCAL_TOOLS.filter((s) => s.platformOnly !== true).map((s) => s.tool),
].sort();
const settingsKeys = async () =>
	Object.keys(
		(await toolNamed("update_campaign_settings"))?.inputSchema
			.properties as object,
	);

describe("a nonprofit's own site on better.giving", () => {
	beforeEach(async () => {
		db.close();
		await connect({ ownSite: true });
	});

	test("is offered its site's tools, the time zone and page content among them, and still its list of nonprofits", async () => {
		expect((await listTools()).map((t) => t.name).sort()).toEqual(ownSiteTools);
		expect(await settingsKeys()).toContain("time_zone");
		expect((await tool("list_nonprofits")).isError).toBeUndefined();
	});

	test.each([
		[502, "site_disconnected"],
		[503, "site_unavailable"],
	])(
		"is known by better.giving's %d %s while it can't answer",
		async (status, code) => {
			answerCatalog(() => problem(status, code));

			expect((await listTools()).map((t) => t.name).sort()).toEqual(
				ownSiteTools,
			);
		},
	);

	test.each([
		[429, "rate_limited"],
		[500, "internal_error"],
	])(
		"is asked again within a minute when a %d %s didn't say",
		async (status, code) => {
			answerCatalog(() => problem(status, code));
			expect(await settingsKeys()).not.toContain("time_zone");
			deployment.intercept(null);

			advance(MINUTE);

			expect(await settingsKeys()).toContain("time_zone");
		},
	);

	test("keeps its tools while the site answers errors later on", async () => {
		await listTools();
		answerCatalog(() => problem(500, "internal"));

		advance(30 * MINUTE);

		expect(await settingsKeys()).toContain("time_zone");
	});
});

test("a plain better.giving account is asked about a site once, and offered no time zone", async () => {
	expect(await settingsKeys()).not.toContain("time_zone");
	advance(30 * MINUTE);
	await listTools();

	expect(
		deployment.calls.filter((c) => c.path === "/connector/v1/content/catalog"),
	).toHaveLength(1);
});

test("a reconnect, a new row, asks hello again", async () => {
	await listTools();
	const asked = hellos().length;
	const tokens = await connectFlow(call, deployment, BASE).connect();
	bearer = `Bearer ${tokens.access_token}`;
	// the connect flow's own hello is not the one under test
	deployment.calls.length = 0;

	await listTools();

	expect(asked + hellos().length).toBe(2);
});
