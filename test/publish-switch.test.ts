import { afterEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import type { Db } from "../src/db";
import {
	BLOCK_ACTIONS,
	CONTENT_ACTIONS,
	type FakeDeployment,
	fakeDeployment,
	fakeNetwork,
} from "./fake-deployment";
import { BASE, env, MCP_VERSIONS, mcpRequest, rpc, warmUp } from "./harness";
import type { Call } from "./oauth";
import { connectFlow } from "./operator";
import { freshDb } from "./support";

// Publishing and unpublishing on each kind of site, end to end. An older
// Standalone site ignores `published` and publishes whatever it is sent, so
// what reaches the site matters as much as what the chat is told.

let db: Db | undefined;
let deployment: FakeDeployment;
let call: Call;
let bearer: string;
let rpcId = 0;

type Site = "switch" | "older" | "older-blocks" | "platform";

async function serve(site: Site) {
	db = await freshDb();
	deployment = fakeDeployment({
		name: "Hope Shelter",
		platform: site === "platform",
		publishSwitch: site === "switch",
	});
	if (site !== "platform")
		deployment.setActions(
			site === "older-blocks" ? BLOCK_ACTIONS : CONTENT_ACTIONS,
		);
	const app = createApp({
		env,
		db,
		fetch: fakeNetwork(deployment),
		platformOrigin: deployment.origin,
	});
	call = async (req) => app.request(req);
	await warmUp(call);
	bearer = `Bearer ${(await connectFlow(call, deployment, BASE).connect()).access_token}`;
}

afterEach(() => {
	db?.close();
	db = undefined;
});

type Result = {
	isError?: boolean;
	content: { text: string }[];
	structuredContent?: Record<string, unknown>;
};

const send = (method: string, params?: Record<string, unknown>) =>
	call(mcpRequest(MCP_VERSIONS[0], bearer, method, params, ++rpcId));
const tool = async (
	name: string,
	args: Record<string, unknown>,
): Promise<Result> =>
	(await rpc(await send("tools/call", { name, arguments: args }))).result;
const said = (result: Result) => result.content.map((c) => c.text).join("\n");

/** The publish requests the site got, by body. */
const publishes = () =>
	deployment.calls
		.filter((c) => c.path.endsWith("/publish"))
		.map((c) => c.body);
/** Every request that could change something. */
const writes = () => deployment.calls.filter((c) => c.method !== "GET");
const statusOf = async (id: string) =>
	(await tool("get_campaign", { id })).structuredContent?.status;

const heldOn = async (id: string) =>
	(await tool("get_campaign", { id })).structuredContent
		?.has_unpublished_changes;

/** A campaign in `status`, with the calls that made it forgotten. */
const seeded = async (status: "draft" | "published") => {
	const id = deployment.seedCampaign("Winter Coats", status);
	await tool("get_campaign", { id });
	deployment.calls.length = 0;
	return id;
};

describe("a site with the publish switch", () => {
	test("the photo card says donors see a live campaign's new photo at once", async () => {
		await serve("switch");
		const id = await seeded("published");

		const result = await tool("show_photo", { campaign_id: id });

		expect(result.structuredContent).toMatchObject({ live: true });
	});

	test("publishing sends published true alone and says the campaign is live", async () => {
		await serve("switch");
		const id = await seeded("draft");

		const result = await tool("publish_campaign", { id });

		expect(result.isError).toBeFalsy();
		expect(publishes()).toEqual([{ published: true }]);
		expect(result.structuredContent).toMatchObject({ status: "published" });
		expect(result.content.at(-1)?.text).toBe("Winter Coats is live");
		expect(said(result)).not.toContain("not applied");
	});

	test.each([true, false])(
		"a lost answer to published %s says it may have gone through",
		async (published) => {
			await serve("switch");
			const id = await seeded(published ? "draft" : "published");
			deployment.intercept((req) =>
				req.method === "POST" ? new Response(null, { status: 502 }) : undefined,
			);

			const result = await tool("publish_campaign", { id, published });

			expect(result.isError).toBe(true);
			expect(said(result)).toBe(
				"Hope Shelter's donation site didn't confirm this. It may have gone through. Check with get_campaign before trying again.",
			);
		},
	);

	test("unpublishing takes the campaign down, and it can go live again", async () => {
		await serve("switch");
		const id = await seeded("published");

		const down = await tool("publish_campaign", { id, published: false });

		expect(publishes()).toEqual([{ published: false }]);
		expect(down.content.at(-1)?.text).toBe(
			"Winter Coats is unpublished: donors can't see it",
		);
		expect(await statusOf(id)).toBe("draft");

		await tool("publish_campaign", { id, published: true });

		expect(await statusOf(id)).toBe("published");
	});

	test.each(["prg_1", null])(
		"an answer to where the gifts go (%s) is not sent, and the chat is told so",
		async (gifts_go_to) => {
			await serve("switch");
			const id = await seeded("draft");

			const result = await tool("publish_campaign", { id, gifts_go_to });

			expect(publishes()).toEqual([{ published: true }]);
			expect(said(result)).toContain("gifts_go_to was not applied");
		},
	);

	test("the card publishes and unpublishes, and says the site has the switch", async () => {
		await serve("switch");
		const id = await seeded("draft");

		const live = await tool("app_publish_campaign", { id, giftsGoTo: null });
		const down = await tool("app_publish_campaign", {
			id,
			giftsGoTo: null,
			published: false,
		});

		expect(publishes()).toEqual([{ published: true }, { published: false }]);
		expect(live.structuredContent).toMatchObject({
			publishSwitch: true,
			campaign: { status: "published" },
		});
		expect(down.structuredContent).toMatchObject({
			publishSwitch: true,
			campaign: { status: "draft" },
		});
	});

	test("the editor publishes without an answer to where the gifts go", async () => {
		await serve("switch");
		const id = await seeded("draft");

		const result = await tool("app_publish_campaign", { id });

		expect(result.isError).toBeFalsy();
		expect(publishes()).toEqual([{ published: true }]);
	});

	test("a card drawn before the switch that names a program publishes nothing", async () => {
		await serve("switch");
		const id = await seeded("draft");

		const result = await tool("app_publish_campaign", {
			id,
			giftsGoTo: "prg_1",
		});

		expect(result.isError).toBe(true);
		expect(said(result)).toMatch(/^Nothing was published/);
		expect(writes()).toEqual([]);
	});
});

describe.each(["older", "older-blocks"] as const)("an %s site", (site) => {
	test("the photo card doesn't say donors see a live campaign's new photo at once", async () => {
		await serve(site);
		const id = await seeded("published");

		const result = await tool("show_photo", { campaign_id: id });

		expect(result.structuredContent).toMatchObject({ live: false });
	});

	test.each([
		{ args: { gifts_go_to: "prg_1" } },
		{ args: { gifts_go_to: "prg_1", published: true } },
	])("publishing sends what it always did: $args", async ({ args }) => {
		await serve(site);
		const id = await seeded("draft");

		const result = await tool("publish_campaign", { id, ...args });

		expect(result.isError).toBeFalsy();
		expect(publishes()).toEqual([{ gifts_go_to: "prg_1" }]);
		expect(said(result)).not.toContain("not applied");
		expect(await statusOf(id)).toBe("published");
	});

	test.each(["draft", "published"] as const)(
		"unpublishing a %s campaign sends no write and leaves it as it was",
		async (status) => {
			await serve(site);
			const id = await seeded(status);

			const chat = await tool("publish_campaign", { id, published: false });
			const card = await tool("app_publish_campaign", {
				id,
				giftsGoTo: null,
				published: false,
			});

			for (const result of [chat, card]) {
				expect(result.isError).toBe(true);
				expect(said(result)).toBe(
					"Nothing was changed: Hope Shelter's Better Giving site can't unpublish a campaign from here until the site is updated.",
				);
			}
			expect(writes()).toEqual([]);
			expect(await statusOf(id)).toBe(status);
		},
	);

	test("the card still sends where the gifts go", async () => {
		await serve(site);
		const id = await seeded("draft");

		const result = await tool("app_publish_campaign", {
			id,
			giftsGoTo: "prg_1",
		});

		expect(publishes()).toEqual([{ gifts_go_to: "prg_1" }]);
		expect(result.structuredContent).toMatchObject({
			campaign: { status: "published" },
		});
		expect(result.structuredContent).not.toHaveProperty("publishSwitch");
	});

	test("publishing a live campaign with a held edit sends it", async () => {
		await serve(site);
		const id = await seeded("published");
		await tool("update_campaign_settings", {
			id,
			goal: { amount: "500.00", currency: "USD" },
		});
		expect(await heldOn(id)).toBe(true);
		deployment.calls.length = 0;

		const result = await tool("publish_campaign", { id });

		expect(result.isError).toBeFalsy();
		expect(publishes()).toEqual([{}]);
		expect(await heldOn(id)).toBe(false);
	});

	test("the editor is told a live campaign's save is held until the next publish", async () => {
		await serve(site);
		const id = await seeded("published");
		const opened = await tool("open_campaign_editor", { id });
		const page = opened.structuredContent?.page;

		const saved = await tool("app_save_campaign_edit", {
			id,
			expectedVersion: null,
			page,
			draftRevision: null,
		});

		expect(opened.structuredContent).not.toHaveProperty("holdsLiveEdits");
		expect(saved.structuredContent).toMatchObject({ holdsLiveEdits: true });
	});

	test("the card's publish on an already live campaign sends no write and is no error", async () => {
		await serve(site);
		const id = await seeded("published");

		const result = await tool("app_publish_campaign", { id, giftsGoTo: null });

		expect(result.isError).toBeFalsy();
		expect(writes()).toEqual([]);
	});
});

describe("a site that can't be told apart", () => {
	const json = (body: unknown, status = 200) => Response.json(body, { status });
	const at = (req: Request) => new URL(req.url).pathname;
	/** Answers the campaign's read or the content catalog in the site's place. */
	const answering =
		(path: RegExp, response: (req: Request) => Response | Promise<Response>) =>
		(req: Request) =>
			req.method === "GET" && path.test(at(req)) ? response(req) : undefined;
	const CAMPAIGN = /\/campaigns\/[^/]+$/;
	const CATALOG = /\/content\/catalog$/;
	const campaign = { id: "cmp_1", title: "Winter Coats", status: "published" };

	test.each([
		{
			case: "neither mark: an older catalog, and a campaign without has_unpublished_changes",
			site: "older" as const,
			handler: answering(CAMPAIGN, () => json(campaign)),
		},
		{
			case: "neither mark: no content catalog at all",
			site: "older-blocks" as const,
			handler: answering(CAMPAIGN, () => json(campaign)),
		},
		{
			case: "both marks",
			site: "switch" as const,
			handler: answering(CAMPAIGN, () =>
				json({ ...campaign, has_unpublished_changes: false }),
			),
		},
		{
			case: "a catalog that fails",
			site: "older" as const,
			handler: answering(CATALOG, () => new Response("down", { status: 502 })),
		},
		{
			case: "a catalog behind a wall",
			site: "older" as const,
			handler: answering(CATALOG, () => new Response("no", { status: 403 })),
		},
		{
			case: "a catalog that isn't an object",
			site: "older" as const,
			handler: answering(CATALOG, () => json([])),
		},
		{
			case: "a has_unpublished_changes that isn't a boolean",
			site: "older" as const,
			handler: answering(CAMPAIGN, () =>
				json({ ...campaign, has_unpublished_changes: null }),
			),
		},
		{
			case: "a campaign read that fails",
			site: "switch" as const,
			handler: answering(CAMPAIGN, () => new Response("down", { status: 502 })),
		},
	])(
		"$case: publish and unpublish are refused with no write",
		async ({ site, handler }) => {
			await serve(site);
			const id = await seeded("published");
			deployment.intercept(handler);

			for (const published of [true, false]) {
				const chat = await tool("publish_campaign", { id, published });
				const card = await tool("app_publish_campaign", {
					id,
					giftsGoTo: null,
					published,
				});
				for (const result of [chat, card]) {
					expect(result.isError).toBe(true);
					expect(said(result)).toMatch(/^Nothing was changed: /);
				}
			}
			expect(writes()).toEqual([]);
		},
	);

	test("a site rolled back from the switch is read afresh: no kind is remembered", async () => {
		await serve("switch");
		const id = await seeded("published");
		await tool("publish_campaign", { id, published: false });
		await tool("publish_campaign", { id });
		deployment.intercept(
			(req) =>
				answering(CAMPAIGN, () =>
					json({ ...campaign, has_unpublished_changes: false }),
				)(req) ?? answering(CATALOG, () => json({ content: [] }))(req),
		);
		deployment.calls.length = 0;

		const result = await tool("publish_campaign", { id, published: false });

		expect(result.isError).toBe(true);
		expect(writes()).toEqual([]);
	});
});

describe("better.giving", () => {
	test("publish_campaign takes no published, and asks the site no new question", async () => {
		await serve("platform");
		const id = await seeded("draft");

		const refused = await tool("publish_campaign", { id, published: false });

		expect(refused.isError).toBe(true);
		expect(deployment.calls).toEqual([]);

		await tool("publish_campaign", { id, gifts_go_to: null });

		expect(deployment.calls.map((c) => [c.method, c.body])).toEqual([
			["GET", null],
			["POST", { gifts_go_to: null }],
		]);
	});

	test("its card can't unpublish, and never offers to", async () => {
		await serve("platform");
		const id = await seeded("published");

		const refused = await tool("app_publish_campaign", {
			id,
			giftsGoTo: null,
			published: false,
		});
		const card = await tool("show_campaign_results", { id });

		expect(refused.isError).toBe(true);
		expect(writes()).toEqual([]);
		expect(await statusOf(id)).toBe("published");
		expect(card.structuredContent).not.toHaveProperty("publishSwitch");
	});
});

describe.each(["platform", "older", "older-blocks"] as const)(
	"a card's publish that doesn't say where the gifts go (%s)",
	(site) => {
		test("is refused before any write when it is the first", async () => {
			await serve(site);
			const id = await seeded("draft");

			const result = await tool("app_publish_campaign", { id });

			expect(result.isError).toBe(true);
			expect(said(result)).toBe(
				"Nothing was published: ask in the chat to publish this campaign, so you can choose where the gifts go.",
			);
			expect(writes()).toEqual([]);
			expect(await statusOf(id)).toBe("draft");
		});

		test("is no error on a campaign that is live already", async () => {
			await serve(site);
			const id = await seeded("published");

			const result = await tool("app_publish_campaign", { id });

			expect(result.isError).toBeFalsy();
			expect(result.structuredContent).toMatchObject({
				campaign: { status: "published" },
			});
		});
	},
);

describe.each(["platform", "older", "older-blocks"] as const)(
	"a card's publish of a campaign that has ended (%s)",
	(site) => {
		test.each([{}, { giftsGoTo: null }, { giftsGoTo: "prg_1" }])(
			"is refused before any write, whatever it says of the gifts: %j",
			async (answer) => {
				await serve(site);
				const id = await seeded("published");
				await tool("end_campaign", { id });
				deployment.calls.length = 0;

				const result = await tool("app_publish_campaign", { id, ...answer });

				expect(result.isError).toBe(true);
				expect(said(result)).toBe(
					"Nothing was published: this campaign has ended.",
				);
				expect(writes()).toEqual([]);
			},
		);
	},
);

test.each([
	["platform", true],
	["older", true],
	["older-blocks", true],
	["switch", undefined],
] as const)(
	"the editor is told whether publishing a draft picks its fund (%s)",
	async (site, picks) => {
		await serve(site);

		const draft = await tool("open_campaign_editor", {
			id: await seeded("draft"),
		});
		const live = await tool("open_campaign_editor", {
			id: await seeded("published"),
		});

		expect(draft.structuredContent).toMatchObject({
			campaign: { status: "draft" },
		});
		expect(live.structuredContent).toMatchObject({
			campaign: { status: "published" },
		});
		expect(draft.structuredContent?.publishPicksFund).toBe(picks);
		expect(live.structuredContent?.publishPicksFund).toBeUndefined();
	},
);
