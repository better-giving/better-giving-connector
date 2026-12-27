import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from "vitest";
import { createApp } from "../src/app";
import type { Db } from "../src/db";
import { LINKS_ONLY, MAX_NOTE } from "../src/mcp/actions";
import {
	ALL_ACTIONS,
	BLOCK_ACTIONS,
	CONTENT_ACTIONS,
	type FakeDeployment,
	fakeDeployment,
	fakeNetwork,
} from "./fake-deployment";
import {
	BASE,
	env,
	MCP_VERSIONS,
	type McpVersion,
	mcpOpen,
	mcpRequest,
	rpc,
	warmUp,
} from "./harness";
import type { Call } from "./oauth";
import { connectFlow } from "./operator";
import {
	connectionRows,
	failingDb,
	freshDb,
	NO_CONNECTION_ROWS,
	StoreDown,
} from "./support";

let db: Db;
let deployment: FakeDeployment;
let call: Call;
let bearer: string;

beforeEach(async () => {
	db = await freshDb();
	deployment = fakeDeployment({ name: "Hope Shelter" });
	// where the site moves to in the "moved" tests; hello there confirms it
	const www = fakeDeployment({
		host: "www.hopeshelter.org",
		name: "Hope Shelter",
	});
	const app = createApp({
		env,
		db,
		fetch: fakeNetwork(deployment, www),
		platformOrigin: deployment.origin,
	});
	call = async (req) => app.request(req);
	await warmUp(call);
	bearer = `Bearer ${(await connectFlow(call, deployment, BASE).connect()).access_token}`;
	// A connection's first request asks its deployment's hello; settled here,
	// a test's own requests are the ones that reach it.
	await call(mcpRequest(MCP_VERSIONS[0], bearer, "tools/list"));
	return () => db.close();
});

afterEach(() => {
	vi.restoreAllMocks();
});

let version: McpVersion;
let rpcId = 0;
const send = (method: string, params?: Record<string, unknown>) =>
	call(mcpRequest(version, bearer, method, params, ++rpcId));

const listTools = async () =>
	(await rpc(await send("tools/list"))).result.tools;

const tool = async (name: string, args: Record<string, unknown> = {}) =>
	(await rpc(await send("tools/call", { name, arguments: args }))).result;

// The text answer: the first content item. A success's summary line follows it.
const textOf = (result: { content: { text: string }[] }) =>
	result.content[0]?.text ?? "";

// A successful tool call's lead line, the sentence naming the org above the JSON.
const leadOf = (result: { content: { text: string }[] }) =>
	textOf(result).split("\n")[0];

// The deployment's JSON a successful tool call answers with: its last line,
// below the lead (and, on a replay, the replay notice).
const json = (result: { content: { text: string }[] }) =>
	JSON.parse(textOf(result).split("\n").at(-1) ?? "");

describe.each(MCP_VERSIONS)("over MCP %s", (v) => {
	beforeAll(() => {
		version = v;
	});

	const READ = {
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: false,
	};
	const ADD = {
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: false,
		openWorldHint: true,
	};
	const OVERWRITES = {
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: true,
	};
	const DESTRUCTIVE = { ...OVERWRITES, destructiveHint: true };

	test("tools/list offers one tool per action, and the connector's own, each with its annotations", async () => {
		const tools = await listTools();

		expect(
			Object.fromEntries(
				tools.map(
					(t: {
						name: string;
						title: string;
						annotations: { title: string };
					}) => {
						const { title, ...hints } = t.annotations;
						expect(title).toBe(t.title);
						return [t.name, hints];
					},
				),
			),
		).toEqual({
			list_campaigns: READ,
			get_campaign: READ,
			create_campaign: { ...ADD, idempotentHint: true },
			update_campaign_blocks: OVERWRITES,
			update_campaign_content: OVERWRITES,
			update_campaign_settings: OVERWRITES,
			publish_campaign: DESTRUCTIVE,
			end_campaign: DESTRUCTIVE,
			get_donation_page: READ,
			update_donation_page_blocks: OVERWRITES,
			update_donation_page_content: OVERWRITES,
			reset_donation_page: DESTRUCTIVE,
			get_block_catalog: READ,
			get_content_catalog: READ,
			list_forms: READ,
			get_form: READ,
			create_form: ADD,
			update_form: OVERWRITES,
			get_results: READ,
			list_donations: READ,
			list_donors: READ,
			get_donor: READ,
			list_recurring_gifts: READ,
			record_donation: { ...ADD, idempotentHint: true },
			create_photo_upload_link: ADD,
			get_profile: READ,
			recommend_campaign_presets: READ,
			show_welcome: READ,
			show_campaign_create: READ,
			show_campaigns: READ,
			show_campaign_results: READ,
			open_campaign_editor: READ,
			show_photo: READ,
			set_campaign_photo: OVERWRITES,
			app_create_campaign: ADD,
			app_publish_campaign: DESTRUCTIVE,
			app_end_campaign: DESTRUCTIVE,
			app_get_campaign_editor: READ,
			app_save_campaign_edit: OVERWRITES,
			app_set_campaign_photo: OVERWRITES,
			app_photo_upload_link: ADD,
		});
	});

	// A fresh connection to the same deployment, after its served actions are
	// set, so tools/list reflects what hello listed at connect time.
	const connectWith = async (actions: readonly string[]) => {
		deployment.setActions(actions);
		const token = (await connectFlow(call, deployment, BASE).connect())
			.access_token;
		const listing = `Bearer ${token}`;
		const res = await call(
			mcpRequest(version, listing, "tools/list", undefined, ++rpcId),
		);
		return (await rpc(res)).result.tools.map((t: { name: string }) => t.name);
	};

	test("tools/list offers only the tools whose action the deployment serves", async () => {
		const names = await connectWith(
			ALL_ACTIONS.filter((a) => a !== "photos.upload_link"),
		);

		expect(names).not.toContain("create_photo_upload_link");
		expect(names).toContain("publish_campaign");
		expect(names).toContain("list_campaigns");
	});

	test("a deployment that serves every action offers every tool", async () => {
		const names = await connectWith(ALL_ACTIONS);

		// and the connector's own: get_profile, recommend_campaign_presets and the
		// fourteen widget tools, which need no action of their own
		expect(new Set(names).size).toBe(ALL_ACTIONS.length + 2 + 14);
	});

	test("the instructions name only the confirm tools the deployment serves", async () => {
		deployment.setActions(
			ALL_ACTIONS.filter((a) => a !== "donation_page.reset"),
		);
		const token = (await connectFlow(call, deployment, BASE).connect())
			.access_token;
		const { instructions } = (
			await rpc(await call(mcpOpen(version, `Bearer ${token}`)))
		).result;

		const waiting = instructions.match(
			/Before (.+), say what will change/,
		)?.[1];
		expect(waiting).toBe(
			"publish_campaign, end_campaign or update_donation_page_content",
		);
	});

	// The card tools in the order the instructions list them, and the data
	// tool that points at each card it shares data with.
	const CARD_TOOLS = [
		"show_campaigns",
		"show_campaign_results",
		"open_campaign_editor",
		"show_campaign_create",
		"show_photo",
	];
	const POINTS_AT = {
		list_campaigns: { card: "show_campaigns", action: "campaigns.list" },
		get_campaign: { card: "show_campaign_results", action: "campaigns.get" },
	};

	const withoutActions = (...dropped: string[]) =>
		ALL_ACTIONS.filter((a) => !dropped.includes(a));

	// What a fresh connection is told: its instructions and its tools.
	const connectSeeing = async (
		actions: readonly string[],
		opts: { scope?: string } = {},
	) => {
		deployment.setActions(actions);
		const token = (await connectFlow(call, deployment, BASE, opts).connect())
			.access_token;
		const listing = `Bearer ${token}`;
		const { instructions } = (await rpc(await call(mcpOpen(version, listing))))
			.result;
		const tools: { name: string; description: string }[] = (
			await rpc(
				await call(
					mcpRequest(version, listing, "tools/list", undefined, ++rpcId),
				),
			)
		).result.tools;
		// "Show the operator a card, ...: show_campaigns for browsing campaigns; ..."
		const line = instructions.match(/Show the operator a card[^:]*: (.+?)\.\s/);
		const cardsNamed: string[] =
			line === null
				? []
				: line[1].split("; ").map((entry: string) => entry.split(" for ")[0]);
		return { instructions, tools, cardsNamed };
	};

	test.each([
		{ served: ALL_ACTIONS, cards: CARD_TOOLS },
		{
			// results.summary is needed by every card but the editor and the photo
			served: withoutActions("results.summary"),
			cards: ["open_campaign_editor", "show_photo"],
		},
		{
			served: withoutActions("campaigns.get", "results.summary"),
			cards: [],
		},
		{
			// the results card needs donations.list, the campaigns card does not:
			// list_campaigns keeps its pointer and get_campaign has none
			served: withoutActions("donations.list"),
			cards: ["show_campaigns", "open_campaign_editor", "show_photo"],
		},
	])(
		"the instructions name each registered card tool and no other: $cards",
		async ({ served, cards }) => {
			const { instructions, tools, cardsNamed } = await connectSeeing(served);

			expect(CARD_TOOLS.filter((c) => tools.some((t) => t.name === c))).toEqual(
				cards,
			);
			expect(cardsNamed).toEqual(cards);
			for (const card of CARD_TOOLS)
				expect(instructions.includes(card)).toBe(cards.includes(card));

			for (const [name, { card, action }] of Object.entries(POINTS_AT)) {
				const tool = tools.find((t) => t.name === name);
				if (!(served as readonly string[]).includes(action)) {
					expect(tool).toBeUndefined();
					continue;
				}
				if (tool === undefined) throw new Error(`${name} is not listed`);
				// its own card only, and only where that card is registered
				for (const other of CARD_TOOLS)
					expect(tool.description.includes(other)).toBe(
						other === card && cards.includes(card),
					);
				expect(tool.description.endsWith(LINKS_ONLY)).toBe(true);
				if (cards.includes(card))
					expect(tool.description).toContain(
						`call ${card} instead: this tool is for your own reasoning`,
					);
			}
		},
	);

	test("a read-only connection is pointed at the two view cards only", async () => {
		const { instructions, tools, cardsNamed } = await connectSeeing(
			ALL_ACTIONS,
			{ scope: "offline_access read_only" },
		);

		expect(instructions).toContain("This connection is read-only");
		expect(cardsNamed).toEqual(["show_campaigns", "show_campaign_results"]);
		for (const card of [
			"open_campaign_editor",
			"show_campaign_create",
			"show_photo",
		])
			expect(instructions.includes(card)).toBe(false);
		// the pointers lead somewhere this connection can call
		for (const card of cardsNamed)
			expect(tools.map((t) => t.name)).toContain(card);
	});

	const PRESS_IS_YES =
		"that press already made the change: don't call the tool for it again, and don't ask.";

	test.each([
		{
			case: "every action served",
			served: ALL_ACTIONS,
			opts: {},
			buttons: "Publish, Unpublish or End campaign",
		},
		{
			case: "only publishing waits",
			served: withoutActions("campaigns.end", "donation_page.reset"),
			opts: {},
			buttons: "Publish or Unpublish",
		},
		{
			case: "only resetting waits",
			served: withoutActions("campaigns.publish", "campaigns.end"),
			opts: {},
			buttons: null,
		},
		{
			case: "a read-only connection",
			served: ALL_ACTIONS,
			opts: { scope: "offline_access read_only" },
			buttons: null,
		},
	])(
		"the instructions tell the model a card press is the operator's yes only where its buttons exist: $case",
		async ({ served, opts, buttons }) => {
			const { instructions } = await connectSeeing(served, opts);

			if (buttons === null) {
				expect(instructions).not.toContain("pressed a card's");
				expect(instructions).not.toContain(PRESS_IS_YES);
			} else {
				expect(instructions).toContain(
					`Once the operator says they pressed a card's ${buttons} button, ${PRESS_IS_YES}`,
				);
			}
		},
	);

	test("the instructions name a single confirm tool bare, with no 'or'", async () => {
		// Only one of the four confirm actions is served, so orList takes its
		// one-name branch: the bare name, never "or".
		deployment.setActions(
			ALL_ACTIONS.filter(
				(a) =>
					a !== "campaigns.end" &&
					a !== "donation_page.reset" &&
					a !== "donation_page.update_content",
			),
		);
		const token = (await connectFlow(call, deployment, BASE).connect())
			.access_token;
		const { instructions } = (
			await rpc(await call(mcpOpen(version, `Bearer ${token}`)))
		).result;

		const waiting = instructions.match(
			/Before (.+), say what will change/,
		)?.[1];
		expect(waiting).toBe("publish_campaign");
		// The card sentence names two buttons with "or", so scan only the "Before" one.
		expect(instructions.match(/Before [^.]*\./)?.[0]).not.toContain(" or ");
	});

	test("publish, end and reset are destructive; an overwrite is not", async () => {
		const tools: {
			name: string;
			annotations: { destructiveHint?: boolean; readOnlyHint?: boolean };
		}[] = await listTools();
		const byName = new Map(tools.map((t) => [t.name, t.annotations]));

		for (const name of [
			"publish_campaign",
			"end_campaign",
			"reset_donation_page",
		]) {
			expect(byName.get(name)).toMatchObject({
				readOnlyHint: false,
				destructiveHint: true,
			});
		}
		for (const name of [
			"update_campaign_blocks",
			"update_campaign_content",
			"update_campaign_settings",
			"update_donation_page_blocks",
			"update_donation_page_content",
			"update_form",
		]) {
			expect(byName.get(name)).toMatchObject({
				readOnlyHint: false,
				destructiveHint: false,
			});
		}
	});

	test("exactly the tools that write are open-world", async () => {
		const tools: {
			name: string;
			annotations: { readOnlyHint?: boolean; openWorldHint?: boolean };
		}[] = await listTools();
		const names = (keep: (t: (typeof tools)[number]) => boolean) =>
			tools
				.filter(keep)
				.map((t) => t.name)
				.toSorted();

		expect(names((t) => t.annotations.openWorldHint === true)).toEqual(
			names((t) => t.annotations.readOnlyHint === false),
		);
		expect(names((t) => t.annotations.readOnlyHint === false)).not.toEqual([]);
	});

	test("each tool's input schema requires what its contract body needs", async () => {
		const tools: { name: string; inputSchema: { required?: string[] } }[] =
			await listTools();

		expect(
			Object.fromEntries(
				tools.map((t) => [t.name, (t.inputSchema.required ?? []).toSorted()]),
			),
		).toEqual({
			list_campaigns: [],
			get_campaign: ["id"],
			create_campaign: ["title"],
			update_campaign_blocks: ["blocks", "id"],
			update_campaign_content: ["id"],
			update_campaign_settings: ["id"],
			publish_campaign: ["id"],
			end_campaign: ["id"],
			get_donation_page: [],
			update_donation_page_blocks: ["blocks"],
			update_donation_page_content: ["heading"],
			reset_donation_page: ["confirm"],
			get_block_catalog: [],
			get_content_catalog: [],
			list_forms: [],
			get_form: ["id"],
			create_form: ["name"],
			update_form: ["id"],
			get_results: [],
			list_donations: [],
			list_donors: [],
			get_donor: ["id"],
			list_recurring_gifts: [],
			record_donation: ["amount", "date", "donor", "method"],
			create_photo_upload_link: ["target"],
			get_profile: [],
			recommend_campaign_presets: [],
			show_welcome: [],
			show_campaign_create: [],
			show_campaigns: [],
			show_campaign_results: ["id"],
			open_campaign_editor: ["id"],
			show_photo: ["campaign_id"],
			set_campaign_photo: ["campaign_id", "photo"],
			app_create_campaign: [
				"endDate",
				"goal",
				"suggestedAmounts",
				"theme",
				"title",
			],
			app_publish_campaign: ["id"],
			app_end_campaign: ["id"],
			app_get_campaign_editor: ["id"],
			app_save_campaign_edit: ["expectedVersion", "id", "page"],
			app_set_campaign_photo: ["alt", "downloadUrl", "id"],
			app_photo_upload_link: ["id"],
		});
	});

	test("every widget is listed and read as an MCP App resource with its sandbox rules", async () => {
		const listed = (await rpc(await send("resources/list"))).result.resources;
		expect(listed.map((r: { uri: string }) => r.uri).sort()).toEqual(
			[
				"campaign-create",
				"campaign-editor",
				"campaign-results",
				"campaigns",
				"photo",
				"welcome",
			].map((name) => `ui://better-giving/${name}.html`),
		);
		for (const { uri } of listed) {
			const raw = await rpc(await send("resources/read", { uri }));
			if (!raw.result) throw new Error(JSON.stringify(raw).slice(0, 400));
			const read = raw.result.contents[0];
			expect(read.mimeType).toBe("text/html;profile=mcp-app");
			expect(read.text).toContain("<script");
			expect(read._meta.ui.csp.resourceDomains).toContain(
				"https://*.public.blob.vercel-storage.com",
			);
			expect(read._meta.ui.csp.connectDomains).toEqual([]);
			expect(read._meta.ui.domain).toMatch(/^https?:\/\//);
		}
	});

	test("record_donation offers only the contract's payment methods", async () => {
		const tools = await listTools();
		const record = tools.find(
			(t: { name: string }) => t.name === "record_donation",
		);

		expect(record.inputSchema.properties.method.enum).toEqual([
			"cash",
			"check",
		]);
		expect(record.inputSchema.properties).not.toHaveProperty("campaign_id");
	});

	test("the tools that change what donors see say the operator confirms first", async () => {
		const tools: { name: string; description: string }[] = await listTools();

		const asking = tools
			.filter((t) =>
				/operator confirms it in the chat first/.test(t.description),
			)
			.map((t) => t.name);

		expect(asking).toEqual([
			"publish_campaign",
			"end_campaign",
			"update_donation_page_content",
			"reset_donation_page",
		]);
	});

	test("record_donation says it records an offline gift and moves no money", async () => {
		const tools: { name: string; description: string }[] = await listTools();
		const { description } =
			tools.find((t) => t.name === "record_donation") ?? {};

		expect(description).toMatch(/offline/i);
		expect(description).toMatch(/moves no money/i);
		expect(description).toMatch(/issues no refund/i);
	});

	test.each([
		["update_campaign_blocks", "get_campaign"],
		["update_donation_page_blocks", "get_donation_page"],
	])(
		"%s describes a content edit using %s and the catalog",
		async (name, read) => {
			const tools: { name: string; description: string }[] = await listTools();

			const { description } = tools.find((t) => t.name === name) ?? {};

			expect(description).toContain("Edits the content");
			expect(description).toContain(read);
			expect(description).toContain("get_block_catalog");
		},
	);

	test("no tool or field description frames a page edit as a block replacement or a design change", async () => {
		// The output schemas name the fields the site sends, layout among them.
		const tools: { outputSchema: unknown }[] = await listTools();
		const text = JSON.stringify(
			tools.map(({ outputSchema: _, ...described }) => described),
		);

		for (const phrase of [
			"in order",
			"replaces every block",
			"A block left out is deleted",
			"starting page",
			"layout",
			"palette",
			"variant",
			"background",
		]) {
			expect(text.toLowerCase()).not.toContain(phrase.toLowerCase());
		}
	});

	const SECRET_FIELDS = [
		"key",
		"connection_key",
		"connector_key",
		"secret",
		"password",
		"access_token",
		"refresh_token",
		"authorization",
		"client_secret",
		"api_key",
		"bearer",
	];

	function propertyNames(schema: unknown, out: string[] = []): string[] {
		if (typeof schema !== "object" || schema === null) return out;
		const record = schema as {
			properties?: Record<string, unknown>;
			items?: unknown;
			anyOf?: unknown[];
			oneOf?: unknown[];
		};
		if (record.properties) {
			for (const [name, child] of Object.entries(record.properties)) {
				out.push(name);
				propertyNames(child, out);
			}
		}
		if (record.items) propertyNames(record.items, out);
		for (const list of [record.anyOf, record.oneOf]) {
			if (!list) continue;
			for (const child of list) propertyNames(child, out);
		}
		return out;
	}

	test("no tool input or output schema has a connection key or other secret field", async () => {
		const tools: {
			name: string;
			inputSchema: unknown;
			outputSchema: unknown;
		}[] = await listTools();

		const found = tools.flatMap((t) =>
			[...propertyNames(t.inputSchema), ...propertyNames(t.outputSchema)]
				.filter((name) => SECRET_FIELDS.includes(name))
				.map((name) => `${t.name}.${name}`),
		);

		expect(found).toEqual([]);
	});

	test("a deployment answer that echoes the connection key is returned without it", async () => {
		const key = deployment.issuedKeys[0] ?? "";
		expect(key).not.toBe("");
		deployment.intercept(() =>
			Response.json({
				id: "cmp_x",
				echo: key,
				nested: { note: `prefix ${key} suffix` },
			}),
		);

		const text = textOf(await tool("get_campaign", { id: "cmp_x" }));

		expect(text).not.toContain(key);
		expect(JSON.parse(text.split("\n").at(-1) ?? "")).toEqual({
			id: "cmp_x",
			echo: "[redacted]",
			nested: { note: "prefix [redacted] suffix" },
		});
	});

	test("a problem detail that echoes the connection key is returned without it", async () => {
		const key = deployment.issuedKeys[0] ?? "";
		expect(key).not.toBe("");
		deployment.intercept(() =>
			Response.json(
				{ code: "validation_failed", detail: `saw ${key} and ${key}` },
				{
					status: 422,
					headers: { "content-type": "application/problem+json" },
				},
			),
		);

		const text = textOf(await tool("get_campaign", { id: "cmp_x" }));

		expect(text).not.toContain(key);
		expect(text).toContain("saw [redacted] and [redacted]");
	});

	const GIFT = {
		amount: { amount: "40.00", currency: "USD" },
		date: "2026-10-01",
		donor: { name: "Ada Park", email: "ada@example.org" },
		method: "check",
	};

	// A campaign and a donor on the fake, made through the tools themselves.
	async function seed() {
		const campaign = json(
			await tool("create_campaign", { title: "Winter coats" }),
		);
		const gift = json(await tool("record_donation", GIFT));
		return {
			campaignId: campaign.id as string,
			donorId: gift.donor_id as string,
		};
	}

	type Ids = Awaited<ReturnType<typeof seed>>;

	test.each<
		[
			string,
			(ids: Ids) => Record<string, unknown>,
			string,
			(ids: Ids) => string,
		]
	>([
		[
			"list_campaigns",
			() => ({ status: "draft", limit: 10 }),
			"GET",
			() => "/campaigns",
		],
		[
			"get_campaign",
			(i) => ({ id: i.campaignId }),
			"GET",
			(i) => `/campaigns/${i.campaignId}`,
		],
		[
			"create_campaign",
			() => ({ title: "Spring drive" }),
			"POST",
			() => "/campaigns",
		],
		[
			"update_campaign_blocks",
			(i) => ({
				id: i.campaignId,
				blocks: [{ type: "text", body: "Thank you" }],
			}),
			"PATCH",
			(i) => `/campaigns/${i.campaignId}/blocks`,
		],
		[
			"update_campaign_content",
			(i) => ({ id: i.campaignId, heading: "Warm coats" }),
			"PATCH",
			(i) => `/campaigns/${i.campaignId}/content`,
		],
		[
			"update_campaign_settings",
			(i) => ({
				id: i.campaignId,
				goal: { amount: "5000.00", currency: "USD" },
				end_date: "2026-12-31",
				time_zone: "America/New_York",
			}),
			"PATCH",
			(i) => `/campaigns/${i.campaignId}/settings`,
		],
		[
			"publish_campaign",
			(i) => ({ id: i.campaignId, gifts_go_to: null }),
			"POST",
			(i) => `/campaigns/${i.campaignId}/publish`,
		],
		[
			"end_campaign",
			(i) => ({ id: i.campaignId }),
			"POST",
			(i) => `/campaigns/${i.campaignId}/end`,
		],
		["get_donation_page", () => ({}), "GET", () => "/donation-page"],
		[
			"update_donation_page_blocks",
			() => ({ blocks: [{ type: "hero", heading: "Give today" }] }),
			"PATCH",
			() => "/donation-page/blocks",
		],
		[
			"update_donation_page_content",
			() => ({ heading: "Give today" }),
			"PATCH",
			() => "/donation-page/content",
		],
		[
			"reset_donation_page",
			() => ({ confirm: true }),
			"POST",
			() => "/donation-page/reset",
		],
		["get_block_catalog", () => ({}), "GET", () => "/blocks/catalog"],
		["get_content_catalog", () => ({}), "GET", () => "/content/catalog"],
		["list_forms", () => ({}), "GET", () => "/forms"],
		["get_form", () => ({ id: "frm_1" }), "GET", () => "/forms/frm_1"],
		[
			"create_form",
			() => ({ name: "Gala", allow_recurring: false }),
			"POST",
			() => "/forms",
		],
		[
			"update_form",
			() => ({ id: "frm_1", name: "Main form" }),
			"PATCH",
			() => "/forms/frm_1",
		],
		[
			"get_results",
			(i) => ({ campaign_id: i.campaignId, from: "2026-01-01" }),
			"GET",
			() => "/results",
		],
		["list_donations", () => ({ to: "2026-12-31" }), "GET", () => "/donations"],
		["list_donors", () => ({ q: "ada" }), "GET", () => "/donors"],
		[
			"get_donor",
			(i) => ({ id: i.donorId }),
			"GET",
			(i) => `/donors/${i.donorId}`,
		],
		["list_recurring_gifts", () => ({}), "GET", () => "/recurring"],
		["record_donation", () => GIFT, "POST", () => "/donations"],
		[
			"create_photo_upload_link",
			(i) => ({ target: { kind: "campaign", id: i.campaignId } }),
			"POST",
			() => "/photos/upload-link",
		],
	])(
		"%s runs its contract route with the connection's key",
		async (name, args, method, path) => {
			const ids = await seed();

			const result = await tool(name, args(ids));

			expect(result.isError).toBeUndefined();
			// the card a create answers with is read after its write
			const ran =
				name === "create_campaign"
					? deployment.calls.findLast((c) => c.method !== "GET")
					: deployment.calls.at(-1);
			expect(ran).toMatchObject({
				method,
				path: `/connector/v1${path(ids)}`,
				authorization: `Bearer ${deployment.issuedKeys[0]}`,
			});
		},
	);

	test("a tool answers with the deployment's JSON once, as text", async () => {
		const answer = {
			data: [{ id: "cmp_9", title: "Roof fund" }],
			next_cursor: "25",
		};
		deployment.intercept(() => Response.json(answer));

		const result = await tool("list_campaigns");

		expect(result.structuredContent).toBeUndefined();
		expect(result.content).toHaveLength(1);
		expect(json(result)).toEqual(answer);
	});

	test("a tool with a tailored summary leads with the org's name and the count", async () => {
		await tool("create_campaign", { title: "Winter coats" });
		await tool("create_campaign", { title: "Spring fund" });

		expect(leadOf(await tool("list_campaigns", { status: "draft" }))).toBe(
			"Hope Shelter: 2 drafts.",
		);
		expect(leadOf(await tool("list_campaigns", { limit: 1 }))).toBe(
			"Hope Shelter: 1 campaign. More follow: pass next_cursor as cursor for the next page.",
		);
	});

	describe("an empty range says what exists", () => {
		const reads = (path: string) =>
			deployment.calls.filter(
				(c) => c.method === "GET" && c.path === `/connector/v1${path}`,
			);
		const GIFT_ON = (date: string) => ({
			amount: { amount: "40.00", currency: "USD" },
			date,
			donor: { name: "Ada Park" },
			method: "check",
		});

		test("get_results with gifts in range sums them with no second request", async () => {
			await tool("record_donation", GIFT_ON("2026-10-01"));
			const before = reads("/results").length;

			const result = await tool("get_results", {
				from: "2026-10-01",
				to: "2026-10-31",
			});

			expect(leadOf(result)).toBe(
				"Hope Shelter raised $40.00 from 1 gift from 2026-10-01 to 2026-10-31.",
			);
			expect(reads("/results")).toHaveLength(before + 1);
		});

		test("get_results with none in range reads the all-time total once and says to widen", async () => {
			await tool("record_donation", GIFT_ON("2026-10-01"));
			await tool("record_donation", GIFT_ON("2026-10-02"));
			const before = reads("/results").length;

			const result = await tool("get_results", {
				from: "2025-01-01",
				to: "2025-12-31",
			});

			expect(leadOf(result)).toBe(
				"Hope Shelter had no gifts from 2025-01-01 to 2025-12-31. All time, it has 2 gifts totaling $80.00; widen the range or leave the filters out to see them.",
			);
			expect(json(result)).toMatchObject({ gift_count: 0 });
			expect(
				reads("/results")
					.slice(before)
					.map((c) => c.query),
			).toEqual([{ from: "2025-01-01", to: "2025-12-31" }, {}]);
		});

		test("get_results with no gifts at all says none are recorded", async () => {
			const result = await tool("get_results", { to: "2025-12-31" });

			expect(leadOf(result)).toBe("Hope Shelter has no gifts recorded yet.");
		});

		test("list_donations with none in range counts them all once, with the newest date", async () => {
			await tool("record_donation", GIFT_ON("2026-10-02"));
			await tool("record_donation", GIFT_ON("2026-09-01"));
			const before = reads("/donations").length;

			const result = await tool("list_donations", { from: "2026-11-01" });

			expect(leadOf(result)).toBe(
				"Hope Shelter had no donations from 2026-11-01 on. It has 2 donations in all, the newest on 2026-10-02; widen the range or leave the filters out to see them.",
			);
			expect(json(result)).toEqual({ data: [], next_cursor: null });
			expect(
				reads("/donations")
					.slice(before)
					.map((c) => c.query),
			).toEqual([{ from: "2026-11-01" }, { limit: "100" }]);
		});

		test("list_donations names the newest gift by its time, skipping a date that doesn't parse", async () => {
			deployment.intercept((req) =>
				new URL(req.url).searchParams.get("limit") === "100"
					? Response.json({
							data: [
								{ id: "don_1", date: "2026-10-02T09:00:00Z" },
								{ id: "don_2", date: "2026-10-02T08:00:00-05:00" },
								{ id: "don_3", date: "soon" },
							],
							next_cursor: null,
						})
					: undefined,
			);

			const result = await tool("list_donations", { from: "2026-11-01" });

			expect(leadOf(result)).toBe(
				"Hope Shelter had no donations from 2026-11-01 on. It has 3 donations in all, the newest on 2026-10-02T08:00:00-05:00; widen the range or leave the filters out to see them.",
			);
		});

		test("list_donations past 100 says more than 100", async () => {
			deployment.intercept((req) =>
				new URL(req.url).searchParams.get("limit") === "100"
					? Response.json({
							data: [{ id: "don_1", date: "2026-10-02" }],
							next_cursor: "100",
						})
					: undefined,
			);

			const result = await tool("list_donations", { campaign_id: "cmp_1" });

			expect(leadOf(result)).toBe(
				"Hope Shelter had no donations for campaign cmp_1. It has more than 100 donations in all; widen the range or leave the filters out to see them.",
			);
		});

		test("list_donations with gifts in range counts them with no second request", async () => {
			await tool("record_donation", GIFT_ON("2026-10-02"));
			const before = reads("/donations").length;

			const result = await tool("list_donations", { to: "2026-12-31" });

			expect(leadOf(result)).toBe(
				"Hope Shelter: 1 donation through 2026-12-31.",
			);
			expect(reads("/donations")).toHaveLength(before + 1);
		});
	});

	test("every campaign tool says to show only returned URLs, and no tool describes a click-path", async () => {
		const tools: { name: string; description: string }[] = await listTools();

		for (const name of [
			"list_campaigns",
			"get_campaign",
			"create_campaign",
			"update_campaign_blocks",
			"update_campaign_content",
			"update_campaign_settings",
			"publish_campaign",
			"end_campaign",
			"create_photo_upload_link",
		]) {
			expect({
				name,
				says: tools
					.find((t) => t.name === name)
					?.description.endsWith(
						"Link only to URLs a Better Giving tool returned; never describe click-paths or invent URLs.",
					),
			}).toEqual({ name, says: true });
		}
		const text = JSON.stringify(tools);
		expect(text).not.toContain("Not yet available");
		expect(text).not.toContain("→");
	});

	test("a tool with no tailored summary leads with the org's name", async () => {
		const result = await tool("get_block_catalog");

		expect(leadOf(result)).toBe("From Hope Shelter's Better Giving site:");
		expect(json(result)).toBeTypeOf("object");
	});

	test("query and body carry the tool's arguments, path ids excepted", async () => {
		const { campaignId } = await seed();

		await tool("list_campaigns", { status: "draft", limit: 10 });
		const listed = deployment.calls.at(-1);
		await tool("update_campaign_settings", {
			id: campaignId,
			end_date: "2026-12-31",
		});
		const updated = deployment.calls.at(-1);

		expect(listed?.query).toEqual({ status: "draft", limit: "10" });
		expect(updated?.body).toEqual({ end_date: "2026-12-31" });
	});

	test.each<[string, Record<string, unknown>]>([
		["get_campaign", { id: ".." }],
		["get_campaign", { id: "." }],
		["publish_campaign", { id: "cmp_1/../../donation-page/reset" }],
		["update_form", { id: "frm_1/x", name: "Main form" }],
		["get_results", { campaign_id: "a/b" }],
		["create_photo_upload_link", { target: { kind: "campaign", id: ".." } }],
	])("%s refuses the id in %j before any request", async (name, args) => {
		const before = deployment.calls.length;

		const result = await tool(name, args);

		expect(result.isError).toBe(true);
		expect(deployment.calls.length).toBe(before);
	});

	// A call each tool accepts, and the same call with one thing wrong in it.
	const ACCEPTED: Record<string, Record<string, unknown>> = {
		list_campaigns: {},
		list_forms: {},
		list_donations: {},
		list_donors: {},
		list_recurring_gifts: {},
		get_results: {},
		get_donation_page: {},
		reset_donation_page: { confirm: true },
		create_campaign: { title: "Spring drive" },
		update_campaign_settings: {
			id: "cmp_1",
			end_date: "2026-12-31",
			time_zone: "America/New_York",
		},
		update_campaign_content: { id: "cmp_1", heading: "Warm coats" },
		update_donation_page_content: { heading: null },
		record_donation: GIFT,
		create_photo_upload_link: { target: { kind: "donation_page" } },
	};

	test.each(Object.entries(ACCEPTED))(
		"%s with %j reaches the deployment",
		async (name, args) => {
			const before = deployment.calls.length;

			await tool(name, args);

			const sent = deployment.calls.slice(before);
			// a create also reads what its card shows
			const ran =
				name === "create_campaign"
					? sent.filter((c) => c.method !== "GET")
					: sent;
			expect(ran).toHaveLength(1);
		},
	);

	const GIFT_WITH = (changes: Record<string, unknown>) => ({
		...GIFT,
		...changes,
	});
	const USD = (amount: unknown, currency: unknown = "USD") => ({
		amount,
		currency,
	});

	// [tool, what is wrong, the arguments, what the refusal names]
	const REFUSED: [string, string, Record<string, unknown>, string][] = [
		[
			"record_donation",
			"a bare-string amount",
			GIFT_WITH({ amount: "5" }),
			"amount",
		],
		[
			"record_donation",
			"a fraction of a cent",
			GIFT_WITH({ amount: USD("5.001") }),
			"amount.amount",
		],
		[
			"record_donation",
			"a negative amount",
			GIFT_WITH({ amount: USD("-5.00") }),
			"amount.amount",
		],
		[
			"record_donation",
			"a numeric amount",
			GIFT_WITH({ amount: USD(5) }),
			"amount.amount",
		],
		[
			"record_donation",
			"an amount with a comma",
			GIFT_WITH({ amount: USD("1,000.00") }),
			"amount.amount",
		],
		[
			"record_donation",
			"another currency",
			GIFT_WITH({ amount: USD("5.00", "EUR") }),
			"amount.currency",
		],
		[
			"record_donation",
			"an extra key in the amount",
			GIFT_WITH({ amount: { ...USD("5.00"), tax: "1" } }),
			"Unrecognized key",
		],
		[
			"record_donation",
			"a date in words",
			GIFT_WITH({ date: "yesterday" }),
			"date",
		],
		[
			"record_donation",
			"a date that isn't on the calendar",
			GIFT_WITH({ date: "2026-02-30" }),
			"date",
		],
		[
			"record_donation",
			"a date without zero padding",
			GIFT_WITH({ date: "2026-1-1" }),
			"date",
		],
		[
			"record_donation",
			"a timestamp for a date",
			GIFT_WITH({ date: "2026-10-01T00:00:00Z" }),
			"date",
		],
		[
			"record_donation",
			"a donor email that isn't one",
			GIFT_WITH({ donor: { name: "Ada", email: "ada" } }),
			"donor.email",
		],
		[
			"record_donation",
			"a blank donor name",
			GIFT_WITH({ donor: { name: "  " } }),
			"donor.name",
		],
		[
			"record_donation",
			"an extra key on the donor",
			GIFT_WITH({ donor: { name: "Ada", phone: "555" } }),
			"Unrecognized key",
		],
		[
			"record_donation",
			"an extra key",
			GIFT_WITH({ tip: "5.00" }),
			"Unrecognized key",
		],
		[
			"record_donation",
			"a method outside the contract's",
			GIFT_WITH({ method: "venmo" }),
			"method",
		],
		[
			"record_donation",
			"a method in capitals",
			GIFT_WITH({ method: "Cash" }),
			"method",
		],
		[
			"list_campaigns",
			"a status no campaign has",
			{ status: "archived" },
			"status",
		],
		["list_campaigns", "a limit of 101", { limit: 101 }, "limit"],
		["list_campaigns", "a limit of 0", { limit: 0 }, "limit"],
		["list_campaigns", "a fractional limit", { limit: 1.5 }, "limit"],
		["list_campaigns", "a limit in quotes", { limit: "10" }, "limit"],
		["list_campaigns", "a cursor that is a number", { cursor: 25 }, "cursor"],
		["list_campaigns", "an extra key", { page: 2 }, "Unrecognized key"],
		["list_forms", "a limit of 101", { limit: 101 }, "limit"],
		["list_donations", "a limit of 101", { limit: 101 }, "limit"],
		["list_donations", "a from date in words", { from: "last spring" }, "from"],
		[
			"list_donations",
			"a to date past the month's end",
			{ to: "2026-04-31" },
			"to",
		],
		["list_donors", "a limit of 101", { limit: 101 }, "limit"],
		["list_donors", "a query that is a number", { q: 5 }, "q"],
		["list_recurring_gifts", "a limit of 101", { limit: 101 }, "limit"],
		["get_results", "a from date in words", { from: "2026" }, "from"],
		["get_results", "an extra key", { year: 2026 }, "Unrecognized key"],
		["create_campaign", "a blank title", { title: "   " }, "title"],
		["create_campaign", "a title that is a number", { title: 7 }, "title"],
		[
			"create_campaign",
			"an extra key",
			{ title: "Spring drive", draft: false },
			"Unrecognized key",
		],
		[
			"update_campaign_settings",
			"an end date in words",
			{ id: "cmp_1", end_date: "next year" },
			"end_date",
		],
		[
			"update_campaign_settings",
			"a goal with a bad amount",
			{ id: "cmp_1", goal: USD("5k") },
			"goal.amount",
		],
		[
			"update_campaign_settings",
			"a goal in another currency",
			{ id: "cmp_1", goal: USD("50.00", "GBP") },
			"goal.currency",
		],
		[
			"update_campaign_settings",
			"an extra key in sharing",
			{ id: "cmp_1", sharing: { image: "x" } },
			"Unrecognized key",
		],
		[
			"update_campaign_settings",
			"an extra key",
			{ id: "cmp_1", status: "published" },
			"Unrecognized key",
		],
		[
			"create_photo_upload_link",
			"a target kind it doesn't know",
			{ target: { kind: "form" } },
			"target",
		],
		[
			"create_photo_upload_link",
			"an id on the donation page target",
			{ target: { kind: "donation_page", id: "x" } },
			"Unrecognized key",
		],
		[
			"create_photo_upload_link",
			"a slot that is a number",
			{ target: { kind: "donation_page" }, slot: 3 },
			"slot",
		],
		[
			"get_donation_page",
			"an extra key",
			{ campaign_id: "cmp_1" },
			"Unrecognized key",
		],
		[
			"reset_donation_page",
			"an extra key",
			{ confirm: true, again: true },
			"Unrecognized key",
		],
		["reset_donation_page", "confirm left out", {}, "confirm"],
		[
			"update_campaign_content",
			"no content key",
			{ id: "cmp_1" },
			"Send at least one content key",
		],
		...(
			[
				["a layout", { layout: "feature" }],
				["a palette", { palette: "warm" }],
				["a look", { look: "warm" }],
				["blocks", { blocks: [] }],
				["share channels", { shareChannels: ["email"] }],
			] as const
		).map(
			([what, extra]): [string, string, Record<string, unknown>, string] => [
				"update_campaign_content",
				what,
				{ id: "cmp_1", heading: "Warm coats", ...extra },
				"Unrecognized key",
			],
		),
		[
			"update_campaign_content",
			"a tier of no amount",
			{ id: "cmp_1", tiers: [{ amountMinor: 0, buys: "nothing" }] },
			"tiers",
		],
		[
			"update_campaign_content",
			"a photo past the most a campaign holds",
			{
				id: "cmp_1",
				photos: Array.from({ length: 9 }, (_, at) => ({
					imageId: `00000000-0000-4000-8000-00000000000${at}`,
					alt: null,
				})),
			},
			"photos",
		],
		[
			"update_campaign_content",
			"a cover given as an address",
			{ id: "cmp_1", hero: "https://example.org/cover.png" },
			"hero",
		],
		[
			"update_campaign_content",
			"a photo whose imageId is not an upload's id",
			{ id: "cmp_1", hero: { imageId: "img_cover", alt: null } },
			"hero.imageId",
		],
		["update_donation_page_content", "no heading", {}, "heading"],
		[
			"update_donation_page_content",
			"a story",
			{ heading: "Give", story: { type: "doc", content: [] } },
			"Unrecognized key",
		],
		[
			"update_donation_page_content",
			"a layout",
			{ heading: "Give", layout: "feature" },
			"Unrecognized key",
		],
	];

	test.each(REFUSED)(
		"%s with %s is refused before any request",
		async (name, _, args, names) => {
			const before = deployment.calls.length;

			const result = await tool(name, args);

			expect(result.isError).toBe(true);
			expect(textOf(result)).toContain(`Invalid arguments for tool ${name}`);
			expect(textOf(result)).toContain(names);
			expect(deployment.calls.length).toBe(before);
		},
	);

	test("every tool with a refusal above also has an accepted call", () => {
		const refused = new Set(REFUSED.map(([name]) => name));

		expect([...refused].filter((name) => !(name in ACCEPTED))).toEqual([]);
	});

	test("an id with dots inside it still reaches the deployment", async () => {
		await tool("get_campaign", { id: "cmp.1..2" });

		expect(deployment.calls.at(-1)?.path).toBe(
			"/connector/v1/campaigns/cmp.1..2",
		);
	});

	const connectionCount = async () =>
		(await db.execute("SELECT count(*) AS n FROM connection")).rows[0]?.n;

	test("a refused key answers reconnect, drops the connection and signs the chat app out", async () => {
		deployment.refuseKeys();

		const result = await tool("list_campaigns");

		expect(result.isError).toBe(true);
		expect(textOf(result)).toBe(
			"Better Giving at Hope Shelter no longer accepts this connection. Reconnect Better Giving in your AI assistant's connector settings to keep going.",
		);
		expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
		const next = await send("tools/list");
		expect(next.status).toBe(401);
		expect(next.headers.get("www-authenticate")).toContain(
			`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`,
		);
	});

	test("a site that moved to another address answers reconnect and drops the connection", async () => {
		deployment.intercept(() =>
			Response.redirect(
				"https://www.hopeshelter.org/connector/v1/campaigns",
				301,
			),
		);

		const result = await tool("list_campaigns");

		expect(result.isError).toBe(true);
		expect(textOf(result)).toBe(
			"Hope Shelter's Better Giving site has moved to a new address. Reconnect Better Giving in your AI assistant's connector settings.",
		);
		expect(await connectionRows(db)).toEqual(NO_CONNECTION_ROWS);
		expect((await send("tools/list")).status).toBe(401);
	});

	test("a temporary redirect to another address keeps the connection", async () => {
		deployment.intercept(() =>
			Response.redirect(
				"https://www.hopeshelter.org/connector/v1/campaigns",
				302,
			),
		);

		const result = await tool("list_campaigns");

		expect(result.isError).toBe(true);
		expect(textOf(result)).not.toContain("moved");
		expect(await connectionRows(db)).not.toEqual(NO_CONNECTION_ROWS);
		expect((await send("tools/list")).status).toBe(200);
	});

	test("a release without an action answers update for that tool while others work", async () => {
		deployment.setActions(
			ALL_ACTIONS.filter((a) => a !== "photos.upload_link"),
		);

		const missing = await tool("create_photo_upload_link", {
			target: { kind: "donation_page" },
		});
		const present = await tool("get_donation_page");

		expect(missing.isError).toBe(true);
		expect(textOf(missing)).toBe(
			"Hope Shelter can't do this through the connector yet. The other tools still work.",
		);
		expect(present.isError).toBeUndefined();
		expect(await connectionCount()).toBe(1);
	});

	test("a missing resource answers with the deployment's problem", async () => {
		const result = await tool("get_campaign", { id: "cmp_404" });

		expect(result.isError).toBe(true);
		expect(JSON.parse(textOf(result))).toEqual({
			title: "not_found",
			detail: "No campaign has that id.",
			code: "not_found",
		});
	});

	test("a body the deployment refuses answers with its field errors", async () => {
		const { campaignId } = await seed();

		const result = await tool("update_campaign_blocks", {
			id: campaignId,
			blocks: [{ type: "carousel" }],
		});

		expect(result.isError).toBe(true);
		expect(JSON.parse(textOf(result))).toEqual({
			title: "validation_failed",
			detail: "The request body is invalid.",
			code: "validation_failed",
			errors: [{ path: "blocks.0.type", message: "unknown block type" }],
		});
	});

	test.each([
		["an HTML page", () => new Response("<h1>Forbidden</h1>", { status: 403 })],
		[
			"JSON that isn't a problem",
			() => Response.json({ ok: false }, { status: 403 }),
		],
	])(
		"a refusal carrying %s answers that the site refused",
		async (_, answer) => {
			deployment.intercept(answer);

			const result = await tool("get_donation_page");

			expect(result.isError).toBe(true);
			expect(textOf(result)).toBe(
				"Hope Shelter's Better Giving refused this request.",
			);
		},
	);

	test("a site that doesn't answer usably says so", async () => {
		deployment.intercept(() => new Response("upstream down", { status: 502 }));

		const result = await tool("list_campaigns");

		expect(result.isError).toBe(true);
		expect(textOf(result)).toBe(
			"Hope Shelter's donation site didn't answer. Try again in a moment.",
		);
	});

	// This service again, over the same database, where dropping a connection fails.
	async function serveWithFailingDrop() {
		const failing = failingDb(db);
		failing.failOn(
			/^DELETE FROM connection/,
			new StoreDown("sentinel-store-detail"),
		);
		const app = createApp({
			env,
			db: failing.db,
			fetch: deployment.fetch,
			platformOrigin: deployment.origin,
		});
		call = async (req) => app.request(req);
		await warmUp(call);
	}

	// Every line written to the console while `run` runs: console.log's, then console.error's.
	async function linesDuring(run: () => Promise<unknown>) {
		const out = vi.spyOn(console, "log").mockImplementation(() => {});
		const err = vi.spyOn(console, "error").mockImplementation(() => {});
		await run();
		return [...out.mock.calls, ...err.mock.calls].map(([line]) => String(line));
	}

	test("an unexpected failure answers a generic sentence, not its message", async () => {
		await serveWithFailingDrop();
		deployment.refuseKeys();
		let result: { isError?: boolean; content: { text: string }[] } | undefined;

		await linesDuring(async () => {
			result = await tool("list_campaigns");
		});

		expect(result?.isError).toBe(true);
		expect(textOf(result ?? { content: [] })).toBe(
			"Something went wrong on Better Giving's side. Try again in a moment.",
		);
	});

	const SENTINEL = "sentinel-donor-7c1e";

	test("a tool call logs one line holding no argument, result or key", async () => {
		let result: { content: { text: string }[] } | undefined;

		const lines = await linesDuring(async () => {
			result = await tool("record_donation", {
				...GIFT,
				donor: { name: SENTINEL },
				note: `${SENTINEL}-note`,
			});
		});

		expect(textOf(result ?? { content: [] })).toContain(`${SENTINEL}-note`);
		expect(lines.map((line) => JSON.parse(line))).toEqual([
			{
				kind: "tool",
				tool: "donations.record",
				outcome: "ok",
				ms: expect.any(Number),
			},
		]);
		const written = lines.join("\n");
		expect(written).not.toContain(SENTINEL);
		expect(written).not.toContain("40.00");
		expect(written).not.toContain(deployment.issuedKeys[0]);
	});

	test.each<[string, () => void, string]>([
		["a refused key", () => deployment.refuseKeys(), "key_refused"],
		["a missing action", () => deployment.setActions([]), "needs_update"],
		[
			"a rejection",
			() =>
				deployment.intercept(() =>
					Response.json(
						{ code: "invalid_state", detail: SENTINEL },
						{ status: 409 },
					),
				),
			"rejected",
		],
		[
			"a silent site",
			() => deployment.intercept(() => new Response(null, { status: 503 })),
			"unreachable",
		],
	])(
		"%s logs its outcome and nothing of the answer",
		async (_, arrange, outcome) => {
			arrange();

			const lines = await linesDuring(() => tool("get_donation_page"));

			expect(lines.map((line) => JSON.parse(line))).toEqual([
				{
					kind: "tool",
					tool: "donation_page.get",
					outcome,
					ms: expect.any(Number),
				},
			]);
			expect(lines.join("\n")).not.toContain(SENTINEL);
		},
	);

	test("a tool call refused on its input logs an invalid_input line holding none of it", async () => {
		let result: { isError?: boolean } | undefined;
		const before = deployment.calls.length;

		const lines = await linesDuring(async () => {
			result = await tool("record_donation", {
				...GIFT,
				donor: { name: SENTINEL },
				date: "yesterday",
			});
		});

		expect(result?.isError).toBe(true);
		expect(deployment.calls.length).toBe(before);
		expect(lines.map((line) => JSON.parse(line))).toEqual([
			{
				kind: "tool",
				tool: "donations.record",
				outcome: "invalid_input",
				ms: expect.any(Number),
			},
		]);
		expect(lines.join("\n")).not.toContain(SENTINEL);
	});

	test("a request the MCP handler rejects logs an error line naming only the error", async () => {
		const lines = await linesDuring(async () => {
			const res = await call(
				new Request(`${BASE}/mcp`, {
					method: "POST",
					headers: { authorization: bearer, "content-type": "text/plain" },
					body: SENTINEL,
				}),
			);
			expect(res.status).toBe(415);
		});

		expect(lines.map((line) => JSON.parse(line))).toEqual([
			{ kind: "error", where: "mcp", errorName: "Error" },
		]);
	});

	test("an unexpected failure logs a failed tool line beside its error line", async () => {
		await serveWithFailingDrop();
		deployment.refuseKeys();

		const lines = await linesDuring(() => tool("list_campaigns"));

		expect(lines.map((line) => JSON.parse(line))).toEqual([
			{
				kind: "tool",
				tool: "campaigns.list",
				outcome: "failed",
				ms: expect.any(Number),
			},
			{ kind: "error", where: "mcp", errorName: "StoreDown" },
		]);
	});

	test("the server answers in the protocol version it was asked in", async () => {
		const { result } = await rpc(await call(mcpOpen(version, bearer)));

		expect(
			version === "2025-06-18"
				? result.protocolVersion
				: result.supportedVersions,
		).toEqual(version === "2025-06-18" ? version : [version]);
	});

	test("the server's instructions name every tool that waits for a yes", async () => {
		const res = await call(mcpOpen(version, bearer));
		const { instructions } = (await rpc(res)).result;

		const waiting = instructions.match(
			/Before (.+), say what will change/,
		)?.[1];

		expect(waiting).toBe(
			"publish_campaign, end_campaign, update_donation_page_content or reset_donation_page",
		);
	});

	const unconfirmed = (check: string) =>
		`Hope Shelter's donation site didn't confirm this. It may have gone through. Check with ${check} before trying again.`;

	test.each<[string, string, Record<string, unknown>]>([
		["create_campaign", "list_campaigns", { title: "Spring drive" }],
		["update_campaign_blocks", "get_campaign", { id: "cmp_1", blocks: [] }],
		[
			"update_campaign_content",
			"get_campaign",
			{ id: "cmp_1", heading: "Warm coats" },
		],
		[
			"update_campaign_settings",
			"get_campaign",
			{ id: "cmp_1", end_date: "2026-12-31" },
		],
		["end_campaign", "get_campaign", { id: "cmp_1" }],
		["update_donation_page_blocks", "get_donation_page", { blocks: [] }],
		[
			"update_donation_page_content",
			"get_donation_page",
			{ heading: "Give today" },
		],
		["reset_donation_page", "get_donation_page", { confirm: true }],
		["create_form", "list_forms", { name: "Gala" }],
		["update_form", "get_form", { id: "frm_1", name: "Main form" }],
		["record_donation", "list_donations", GIFT],
	])(
		"%s that gets no answer says to check with %s before trying again",
		async (name, check, args) => {
			deployment.intercept(() => new Response(null, { status: 502 }));

			const result = await tool(name, args);

			expect(result.isError).toBe(true);
			expect(textOf(result)).toBe(unconfirmed(check));
		},
	);

	test("an upload link that gets no answer just asks to try again", async () => {
		deployment.intercept(() => new Response(null, { status: 502 }));

		const result = await tool("create_photo_upload_link", {
			target: { kind: "donation_page" },
		});

		expect(textOf(result)).toBe(
			"Hope Shelter's donation site didn't answer. Try again in a moment.",
		);
	});

	test("a write that fails unexpectedly says it may have gone through", async () => {
		await serveWithFailingDrop();
		deployment.refuseKeys();
		let result: { content: { text: string }[] } | undefined;

		await linesDuring(async () => {
			result = await tool("record_donation", GIFT);
		});

		expect(textOf(result ?? { content: [] })).toBe(
			unconfirmed("list_donations"),
		);
	});

	test.each<[string, Record<string, unknown>, Record<string, unknown>]>([
		[
			"create_form",
			{ name: "Gala", amounts: ["50.00", "100.00"], allow_recurring: true },
			{ name: "Gala", amounts: ["50.00", "100.00"], allow_recurring: true },
		],
		[
			"update_form",
			{ id: "frm_1", allow_recurring: false },
			{ allow_recurring: false },
		],
	])(
		"%s sends form fields beyond its schema to the deployment",
		async (name, args, body) => {
			const result = await tool(name, args);

			expect(result.isError).toBeUndefined();
			expect(deployment.calls.at(-1)?.body).toEqual(body);
		},
	);

	const REPLAY =
		"Already done: this matches an earlier call with the same details, so nothing new was recorded. The original result follows.";

	test("recording the same gift again says it was already done, and a note records another", async () => {
		const first = await tool("record_donation", GIFT);
		const replayed = await tool("record_donation", GIFT);
		const noted = await tool("record_donation", {
			...GIFT,
			note: "the second check",
		});

		expect(textOf(first)).not.toContain(REPLAY);
		expect(textOf(replayed).split("\n")[1]).toBe(REPLAY);
		expect(json(replayed)).toEqual(json(first));
		expect(json(noted)).toMatchObject({ note: "the second check" });
		expect(textOf(noted)).not.toContain(REPLAY);
	});

	test("creating the same campaign again says it was already done", async () => {
		const first = await tool("create_campaign", { title: "Winter drive" });
		const replayed = await tool("create_campaign", { title: "Winter drive" });

		expect(textOf(replayed)).toBe(
			[
				"From Hope Shelter's Better Giving site:",
				REPLAY,
				JSON.stringify(json(first)),
			].join("\n"),
		);
	});

	test("keyed writes send one stable Idempotency-Key and logs leave it out", async () => {
		const lines = await linesDuring(() => tool("record_donation", GIFT));
		const header = deployment.calls.at(-1)?.idempotencyKey ?? "";
		await tool("record_donation", GIFT);

		expect(header).not.toBe("");
		expect(deployment.calls.at(-1)?.idempotencyKey).toBe(header);
		expect(lines.join("\n")).not.toContain(header);
	});

	test("a 409 idempotency conflict is the deployment's problem", async () => {
		deployment.intercept(
			() =>
				new Response(
					JSON.stringify({
						code: "idempotency_conflict",
						detail: "This key already recorded a different gift.",
					}),
					{
						status: 409,
						headers: { "content-type": "application/problem+json" },
					},
				),
		);

		const result = await tool("record_donation", GIFT);

		expect(result.isError).toBe(true);
		expect(JSON.parse(textOf(result))).toMatchObject({
			code: "idempotency_conflict",
		});
	});

	test("a 5xx problem is shown, and a write says to check before trying again", async () => {
		deployment.intercept(
			() =>
				new Response(
					JSON.stringify({
						code: "write_failed",
						detail: "Recording did not complete.",
					}),
					{
						status: 500,
						headers: { "content-type": "application/problem+json" },
					},
				),
		);
		const lines = await linesDuring(async () => {
			const result = await tool("record_donation", GIFT);

			expect(result.isError).toBe(true);
			expect(textOf(result)).toContain('"code":"write_failed"');
			expect(textOf(result)).toContain(
				"It may or may not have been saved; check with list_donations before trying again.",
			);
		});

		expect(lines.map((line) => JSON.parse(line))).toContainEqual(
			expect.objectContaining({
				kind: "tool",
				tool: "donations.record",
				outcome: "server_error",
			}),
		);
	});

	test("a 5xx without a problem body says the site didn't answer", async () => {
		deployment.intercept(() => new Response("upstream", { status: 503 }));

		const result = await tool("get_campaign", { id: "cmp_1" });

		expect(textOf(result)).toBe(
			"Hope Shelter's donation site didn't answer. Try again in a moment.",
		);
	});

	test("list and get campaign point at get_results for the amount raised", async () => {
		const tools: { name: string; description: string }[] = await listTools();

		for (const name of ["list_campaigns", "get_campaign"]) {
			const description = tools.find((t) => t.name === name)?.description ?? "";
			expect(description).toContain("use get_results");
			expect(description).not.toContain("amount raised, and id");
			expect(description).not.toContain("and amount raised");
		}
	});

	test("publish asks the operator where gifts go before the first publish", async () => {
		const tools: {
			name: string;
			description: string;
			inputSchema: { properties: Record<string, { type?: string | string[] }> };
		}[] = await listTools();
		const publish = tools.find((t) => t.name === "publish_campaign");

		expect(publish?.description).toContain("ask the operator");
		expect(publish?.description).toContain("general fund");
		expect(publish?.description).toContain("gifts_go_to");
		expect(publish?.inputSchema.properties.gifts_go_to).toBeDefined();
	});

	test("get_donor pages gifts, and settings take a time zone and sharing message", async () => {
		const tools: {
			name: string;
			inputSchema: { properties: Record<string, unknown> };
		}[] = await listTools();
		const donor = tools.find((t) => t.name === "get_donor");
		const settings = tools.find((t) => t.name === "update_campaign_settings");
		const form = tools.find((t) => t.name === "update_form");

		expect(donor?.inputSchema.properties).toMatchObject({
			cursor: expect.any(Object),
			limit: expect.any(Object),
		});
		expect(settings?.inputSchema.properties).toMatchObject({
			time_zone: expect.any(Object),
			sharing: expect.any(Object),
		});
		expect(form?.inputSchema.properties).toMatchObject({
			confirm: expect.any(Object),
		});
	});

	test("record_donation tells the model to add a note for a second identical gift", async () => {
		const tools: { name: string; description: string }[] = await listTools();
		const description =
			tools.find((t) => t.name === "record_donation")?.description ?? "";

		expect(description).toMatch(/cash or by check/i);
		expect(description).toMatch(/distinguishing note/);
		expect(description).not.toMatch(/bank transfer/i);
	});

	test("publish_campaign leaves gifts_go_to out when the caller does", async () => {
		const { campaignId } = await seed();

		const result = await tool("publish_campaign", { id: campaignId });

		expect(result.isError).toBe(true);
		expect(textOf(result)).toContain("gifts_go_to");
		expect(deployment.calls.at(-1)).toMatchObject({
			method: "POST",
			path: `/connector/v1/campaigns/${campaignId}/publish`,
		});
		expect(deployment.calls.at(-1)?.body).toEqual({});
	});

	test("record_donation sends the note as note and list_donations returns it", async () => {
		const result = await tool("record_donation", {
			...GIFT,
			note: "envelope at the desk",
		});

		expect(deployment.calls.at(-1)?.body).toEqual({
			...GIFT,
			note: "envelope at the desk",
		});
		expect(deployment.calls.at(-1)?.body).not.toHaveProperty("source");
		expect(json(result).note).toBe("envelope at the desk");

		const listed = json(await tool("list_donations"));
		expect(listed.data).toContainEqual(
			expect.objectContaining({ note: "envelope at the desk" }),
		);
	});

	test("list_forms with no filters returns the donation page form the deployment listed", async () => {
		const forms = json(await tool("list_forms"));
		expect(forms.data).toContainEqual(
			expect.objectContaining({ id: "frm_1", name: "Default form" }),
		);

		const page = json(await tool("get_donation_page"));
		expect(page.blocks).toContainEqual({
			type: "donate_form",
			form_id: "frm_1",
		});
	});

	test("list_forms includes a campaign's form with its campaign_id", async () => {
		const campaign = json(
			await tool("create_campaign", { title: "Winter coats" }),
		);
		const forms = json(await tool("list_forms"));

		expect(forms.data).toContainEqual(
			expect.objectContaining({ id: "frm_1", campaign_id: null }),
		);
		expect(forms.data).toContainEqual(
			expect.objectContaining({
				name: "Winter coats form",
				campaign_id: campaign.id,
			}),
		);
	});

	test("list_forms says the list includes page and campaign forms", async () => {
		const tools: { name: string; description: string }[] = await listTools();
		const description =
			tools.find((t) => t.name === "list_forms")?.description ?? "";

		expect(description).toContain(
			"donation page's form and each campaign's form",
		);
		expect(description).toContain("campaign_id");
		expect(description).not.toContain("leaves out");
	});

	test("record_donation trims the note and refuses one over the deployment's limit", async () => {
		await tool("record_donation", { ...GIFT, note: "  envelope  " });
		expect(deployment.calls.at(-1)?.body).toEqual({
			...GIFT,
			note: "envelope",
		});

		const before = deployment.calls.length;
		const long = await tool("record_donation", {
			...GIFT,
			note: "x".repeat(MAX_NOTE + 1),
		});
		expect(long.isError).toBe(true);
		expect(deployment.calls.length).toBe(before);
	});

	describe("on Standalone's content release", () => {
		// A fresh connection after the deployment's served actions are set;
		// tool calls then go through it.
		const connectAs = async (actions: readonly string[]) => {
			deployment.setActions(actions);
			bearer = `Bearer ${(await connectFlow(call, deployment, BASE).connect()).access_token}`;
		};

		const names = async () =>
			(await listTools()).map((t: { name: string }) => t.name);

		test("offers the content tools and none of the block ones", async () => {
			await connectAs(CONTENT_ACTIONS);

			const listed = await names();

			expect(listed).toEqual(
				expect.arrayContaining([
					"update_campaign_content",
					"update_donation_page_content",
					"get_content_catalog",
				]),
			);
			for (const gone of [
				"update_campaign_blocks",
				"update_donation_page_blocks",
				"get_block_catalog",
			]) {
				expect(listed).not.toContain(gone);
			}
		});

		test.each([
			["update_campaign_content", "get_campaign"],
			["update_donation_page_content", "get_donation_page"],
		])(
			"%s describes a content edit read back with %s that sets no design",
			async (name, read) => {
				await connectAs(CONTENT_ACTIONS);
				const tools: { name: string; description: string }[] =
					await listTools();

				const { description = "" } = tools.find((t) => t.name === name) ?? {};

				expect(description).toContain("Edits the");
				expect(description).toContain(read);
				expect(description).toContain(
					"sets no design, colors, blocks, or share buttons",
				);
			},
		);

		test("no tool offered promises to set a layout, palette or blocks", async () => {
			await connectAs(CONTENT_ACTIONS);
			const tools: { description: string }[] = await listTools();

			for (const { description } of tools) {
				expect(description).not.toMatch(
					/\b(sets?|changes?|edits?|picks?|chooses?) (its |the |a )?(layout|palette|blocks?)\b/i,
				);
			}
		});

		test("update_campaign_content writes the keys it names and answers the layout picked", async () => {
			await connectAs(CONTENT_ACTIONS);
			const { id } = json(
				await tool("create_campaign", { title: "Winter coats" }),
			);
			const story = {
				type: "doc",
				content: [
					{
						type: "paragraph",
						content: [{ type: "text", text: "Every coat is a warm night." }],
					},
				],
			};

			const written = await tool("update_campaign_content", {
				id,
				heading: "Warm coats for winter",
				story,
				tiers: [{ amountMinor: 2500, buys: "a coat for one child" }],
			});

			expect(written.isError).toBeUndefined();
			expect(deployment.calls.at(-1)).toMatchObject({
				method: "PATCH",
				path: `/connector/v1/campaigns/${id}/content`,
				body: {
					heading: "Warm coats for winter",
					story,
					tiers: [{ amountMinor: 2500, buys: "a coat for one child" }],
				},
			});
			expect(json(written)).toMatchObject({
				layout: "letter",
				content: { heading: "Warm coats for winter", story },
			});
			expect(json(written)).not.toHaveProperty("blocks");

			const cleared = json(
				await tool("update_campaign_content", { id, tiers: null }),
			);
			expect(cleared.content).not.toHaveProperty("tiers");
			expect(cleared.layout).toBe("card");
			expect(json(await tool("get_campaign", { id }))).toMatchObject({
				layout: "card",
				content: { heading: "Warm coats for winter" },
			});
		});

		test("update_donation_page_content sets the heading, and null puts the default back", async () => {
			await connectAs(CONTENT_ACTIONS);

			const set = await tool("update_donation_page_content", {
				heading: "Give to the Riverbank",
			});
			expect(json(set)).toMatchObject({
				content: { heading: "Give to the Riverbank" },
			});
			expect(json(set)).not.toHaveProperty("blocks");
			expect(deployment.calls.at(-1)).toMatchObject({
				method: "PATCH",
				path: "/connector/v1/donation-page/content",
				body: { heading: "Give to the Riverbank" },
			});

			await tool("update_donation_page_content", { heading: null });
			expect(json(await tool("get_donation_page"))).toMatchObject({
				content: { heading: "" },
			});
		});

		test("get_content_catalog lists every content key and how the layout is picked", async () => {
			await connectAs(CONTENT_ACTIONS);

			const catalog = json(await tool("get_content_catalog"));

			expect(deployment.calls.at(-1)?.path).toBe(
				"/connector/v1/content/catalog",
			);
			expect(catalog.content.map((c: { key: string }) => c.key)).toEqual([
				"heading",
				"lede",
				"story",
				"hero",
				"photos",
				"tiers",
				"faq",
			]);
			expect(catalog.layout).toMatchObject({
				story_threshold: 320,
				feature_extras: 4,
			});
		});

		test("a content edit naming no key, or one that is not content, never reaches the site", async () => {
			await connectAs(CONTENT_ACTIONS);
			const { id } = json(
				await tool("create_campaign", { title: "Winter coats" }),
			);
			const before = deployment.calls.length;

			const empty = await tool("update_campaign_content", { id });
			const layout = await tool("update_campaign_content", {
				id,
				heading: "Changed",
				layout: "feature",
			});

			expect(empty.isError).toBe(true);
			expect(textOf(empty)).toContain("Send at least one content key");
			expect(layout.isError).toBe(true);
			expect(deployment.calls.length).toBe(before);
			expect(json(await tool("get_campaign", { id })).content).toEqual({
				heading: "",
			});
		});

		test("settings that pick share channels answer with the site's refusal", async () => {
			await connectAs(CONTENT_ACTIONS);
			const { id } = json(
				await tool("create_campaign", { title: "Winter coats" }),
			);

			const channels = await tool("update_campaign_settings", {
				id,
				sharing: { message: "Hello", channels: ["email"] },
			});
			const message = await tool("update_campaign_settings", {
				id,
				sharing: { message: "Hello" },
			});

			expect(channels.isError).toBe(true);
			expect(JSON.parse(textOf(channels))).toMatchObject({
				code: "invalid",
				errors: [{ path: "sharing.channels" }],
			});
			expect(message.isError).toBeUndefined();
			expect(json(message).sharing).toEqual({ message: "Hello" });
		});

		test("a photo link names a slot, and a full campaign or the donation page is refused", async () => {
			await connectAs(CONTENT_ACTIONS);
			const { id } = json(
				await tool("create_campaign", { title: "Winter coats" }),
			);

			const cover = await tool("create_photo_upload_link", {
				target: { kind: "campaign", id },
				slot: "cover",
			});
			const block = await tool("create_photo_upload_link", {
				target: { kind: "campaign", id },
				slot: "photo-1",
			});
			const page = await tool("create_photo_upload_link", {
				target: { kind: "donation_page" },
			});
			await tool("update_campaign_content", {
				id,
				hero: { imageId: "00000000-0000-4000-8000-0000000000c0", alt: null },
				photos: Array.from({ length: 8 }, (_, at) => ({
					imageId: `00000000-0000-4000-8000-00000000000${at}`,
					alt: null,
				})),
			});
			const full = await tool("create_photo_upload_link", {
				target: { kind: "campaign", id },
			});
			const replacing = await tool("create_photo_upload_link", {
				target: { kind: "campaign", id },
				slot: "0",
			});

			expect(cover.isError).toBeUndefined();
			expect(textOf(block)).toContain('slot is \\"cover\\"');
			expect(textOf(page)).toContain("The donation page holds no photos");
			expect(textOf(full)).toContain("already holds 8 photos");
			expect(replacing.isError).toBeUndefined();
		});

		test.each([
			[
				"update_campaign_blocks",
				"update_campaign_content",
				(id: string) => ({ id, blocks: [] }),
			],
			[
				"update_donation_page_blocks",
				"update_donation_page_content",
				() => ({ blocks: [] }),
			],
			["get_block_catalog", "get_content_catalog", () => ({})],
		])(
			"%s on a connection made before the update says to use %s after reconnecting",
			async (name, replacement, args) => {
				// Connected while the site served blocks; it has since updated.
				await connectAs(BLOCK_ACTIONS);
				const { id } = json(
					await tool("create_campaign", { title: "Winter coats" }),
				);
				deployment.setActions(CONTENT_ACTIONS);
				const connections = await connectionCount();

				const result = await tool(name, args(id));

				expect(result.isError).toBe(true);
				expect(textOf(result)).toBe(
					`Better Giving at Hope Shelter no longer serves ${name}. It now edits a page's content and arranges the page from it. Use ${replacement} instead. If ${replacement} isn't offered yet, reconnect Better Giving in your AI assistant's connector settings to get it.`,
				);
				expect(await connectionCount()).toBe(connections);
			},
		);

		test("a replaced tool on a connection that already offers its replacement just names it", async () => {
			deployment.setActions(CONTENT_ACTIONS);

			const result = await tool("update_campaign_blocks", {
				id: "cmp_1",
				blocks: [],
			});

			expect(result.isError).toBe(true);
			expect(textOf(result)).toBe(
				"Better Giving at Hope Shelter no longer serves update_campaign_blocks. It now edits a page's content and arranges the page from it. Use update_campaign_content instead.",
			);
		});

		test("a replaced answer is logged as replaced, with no argument in it", async () => {
			deployment.setActions(CONTENT_ACTIONS);
			const out = vi.spyOn(console, "log").mockImplementation(() => {});

			await tool("get_block_catalog");

			expect(out.mock.calls.map(([line]) => JSON.parse(line))).toContainEqual({
				kind: "tool",
				tool: "blocks.catalog",
				outcome: "replaced",
				ms: expect.any(Number),
			});
		});
	});
});
