import { beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app";
import type { Db } from "../src/db";
import { storyDocument, THEMES } from "../src/presets/themes";
import { ResultsAnswer } from "../src/widgets/model";
import {
	CONTENT_ACTIONS,
	type FakeDeployment,
	fakeDeployment,
	fakeNetwork,
} from "./fake-deployment";
import { BASE, env, MCP_VERSIONS, mcpRequest, rpc, warmUp } from "./harness";
import { type Call, GEMINI_REDIRECT_URI } from "./oauth";
import { connectFlow } from "./operator";
import { freshDb } from "./support";

// create_campaign with a preset, end to end: the connector composes the
// deployment's own writes, in order, against a fake keeping each stack's rules.

let db: Db;
let deployment: FakeDeployment;
let call: Call;
let bearer: string;
let rpcId = 0;

async function serve(opts: {
	platform: boolean;
	/** On better.giving, a nonprofit whose own site it hosts. */
	ownSite?: boolean;
	actions?: readonly string[];
	publishSwitch?: boolean;
	/** The chat app's callback; Claude's unless told otherwise. */
	redirectUri?: string;
}) {
	db = await freshDb();
	deployment = fakeDeployment({
		name: "Hope Shelter",
		platform: opts.platform,
		ownSite: opts.ownSite,
		publishSwitch: opts.publishSwitch,
	});
	if (opts.actions) deployment.setActions(opts.actions);
	const app = createApp({
		env,
		db,
		fetch: fakeNetwork(deployment),
		platformOrigin: deployment.origin,
	});
	call = async (req) => app.request(req);
	await warmUp(call);
	bearer = `Bearer ${(await connectFlow(call, deployment, BASE).connect(opts.redirectUri)).access_token}`;
	// hello is asked on the connection's first request; only the tool is under test
	await send("tools/list");
	deployment.calls.length = 0;
}

type Result = {
	isError?: boolean;
	content: { text: string }[];
	structuredContent?: Record<string, unknown>;
};

const send = (method: string, params?: Record<string, unknown>) =>
	call(mcpRequest(MCP_VERSIONS[0], bearer, method, params, ++rpcId));

const tool = async (
	name: string,
	args: Record<string, unknown> = {},
): Promise<Result> =>
	(await rpc(await send("tools/call", { name, arguments: args }))).result;

const usd = (amount: string) => ({ amount, currency: "USD" });
const PRESET = {
	theme: "emergency",
	goal: usd("30000.00"),
	end_date: "2099-12-31",
	suggested_amounts: [usd("25.00"), usd("75.00"), usd("150.00")],
};
const STORY = THEMES.emergency.story;

// What a create sent, up to its last write; the reads after that are its card's.
const writes = () =>
	deployment.calls
		.slice(0, deployment.calls.findLastIndex((c) => c.method !== "GET") + 1)
		.filter((c) => c.method !== "GET" || c.path.endsWith("/forms"))
		.map((c) => ({ method: c.method, path: c.path, body: c.body }));

const failNext = (
	method: string,
	path: RegExp,
	status = 422,
	code = "invalid",
) =>
	deployment.intercept((req) =>
		req.method === method && path.test(new URL(req.url).pathname)
			? Response.json(
					{
						title: code,
						code,
						detail: "Refused by the test.",
						errors: [{ path: "end_date", message: "Refused by the test." }],
					},
					{
						status,
						headers: { "content-type": "application/problem+json" },
					},
				)
			: undefined,
	);

// What the assistant sends when the operator names only a goal and an end date.
const YEAR_END = {
	title: "Year-end giving 2026",
	preset: {
		theme: "year_end",
		goal: usd("12000.00"),
		end_date: "2099-12-31",
		suggested_amounts: [usd("50.00"), usd("100.00")],
	},
};

// What the chat reads, without the JSON under it.
const saidIn = (result: Result) =>
	(result.content[0]?.text ?? "").split("\n").slice(0, -1).join("\n");

// Read as the card itself reads it, so data it would refuse fails here.
const cardOf = (result: Result) =>
	ResultsAnswer.parse(result.structuredContent);

// Every site but a plain better.giving account refuses a first end date sent
// with no time zone.
const ZONED_SITES = [
	[
		"a site with the publish switch",
		{ platform: false, actions: CONTENT_ACTIONS, publishSwitch: true },
	],
	[
		"a site without the publish switch",
		{ platform: false, actions: CONTENT_ACTIONS },
	],
	["an older block site", { platform: false }],
	[
		"a nonprofit's own site on better.giving",
		{ platform: true, ownSite: true, publishSwitch: true },
	],
] as const;
const SITES = [
	["better.giving", { platform: true }, true],
	...ZONED_SITES.map(([name, site]) => [name, site, false] as const),
] as const;

describe.each(SITES)("the created draft's card on %s", (_, site, plain) => {
	beforeEach(async () => {
		await serve(site);
		return () => db.close();
	});

	test("shows what the site saved with the theme's drawing, and its Publish puts the campaign live", async () => {
		const created = await tool("create_campaign", YEAR_END);

		const card = cardOf(created);
		expect(card.campaign).toMatchObject({
			title: YEAR_END.title,
			status: "draft",
			goal: usd("12000.00"),
			endDate: plain ? "2099-12-31" : null,
		});
		expect(card.picture).toMatchObject({ url: null, theme: "year_end" });
		expect(card.readiness.filter((r) => !r.done).map((r) => r.id)).toEqual([
			"photo",
			...(plain ? [] : ["end_date"]),
			"page",
		]);

		const published = await tool("app_publish_campaign", {
			id: card.campaign.id,
			giftsGoTo: null,
		});
		expect(published.isError).toBeUndefined();
		const after = await tool("show_campaign_results", {
			id: card.campaign.id,
		});
		expect(after.structuredContent).toMatchObject({
			campaign: {
				status: "published",
				goal: usd("12000.00"),
				endDate: plain ? "2099-12-31" : null,
			},
		});
	});

	test("signed in from Gemini, the answer is text naming the campaign, its goal and end date, with no card", async () => {
		db.close();
		await serve({ ...site, redirectUri: GEMINI_REDIRECT_URI });

		const listed = (await rpc(await send("tools/list"))).result.tools.map(
			(t: { name: string }) => t.name,
		);
		const created = await tool("create_campaign", YEAR_END);

		expect(listed).toContain("create_campaign");
		expect(
			listed.filter((name: string) => /^(show_|open_|app_)/.test(name)),
		).toEqual([]);
		expect(created.structuredContent).not.toHaveProperty("card");
		const said = saidIn(created);
		for (const part of [YEAR_END.title, "$12,000.00", "Dec 31, 2099"])
			expect(said).toContain(part);
	});

	test("the cards speak of a donation form and gift amounts only where a campaign has them", async () => {
		const presets = await tool("show_campaign_create");
		const { readiness } = cardOf(await tool("create_campaign", YEAR_END));

		expect(presets.structuredContent?.noGiftAmounts).toBe(plain || undefined);
		expect(readiness.some((r) => r.id === "form")).toBe(!plain);
	});

	test("a create alone never publishes", async () => {
		await tool("create_campaign", YEAR_END);

		expect(deployment.calls.map((c) => c.path)).not.toContainEqual(
			expect.stringMatching(/publish/),
		);
	});
});

const ZONE_ASKED =
	"The end date, Dec 31, 2099, isn't set: the site needs the time zone that day ends in. Ask the operator which one, and never choose it for them, since it sets the hour the campaign closes. Then call update_campaign_settings with end_date 2099-12-31 and time_zone together.";

describe.each(ZONED_SITES)(
	"the end date a preset can't set on %s",
	(_, site) => {
		beforeEach(async () => {
			await serve(site);
			return () => db.close();
		});

		test("leaves the goal and story saved, sends no zone, and says what is left for the date", async () => {
			const created = await tool("create_campaign", YEAR_END);

			expect(created.structuredContent).toMatchObject({
				failedStep: null,
				openEndDate: "2099-12-31",
				steps: [
					{ step: "create", status: "done" },
					{ step: "settings", status: "done" },
					{ step: "form", status: "skipped" },
					{ step: "page", status: "done" },
				],
			});
			expect(saidIn(created).split("\n")).toEqual([
				`Created a draft campaign "${YEAR_END.title}" for Hope Shelter from the year-end giving preset: goal $12,000.00 and a starter story for the operator to replace. Donors can't see it until it's published.`,
				OWN_PAGE,
				ZONE_ASKED,
			]);
			expect(created.content[1]?.text).toBe(
				`Draft created: ${YEAR_END.title}, end date needs a time zone`,
			);
			const fromCard = await tool("app_create_campaign", {
				title: "From the card",
				theme: "year_end",
				goal: YEAR_END.preset.goal,
				endDate: YEAR_END.preset.end_date,
				suggestedAmounts: YEAR_END.preset.suggested_amounts,
			});
			expect(fromCard.structuredContent).toMatchObject({
				failedStep: null,
				openEndDate: "2099-12-31",
			});
			expect(fromCard.content[1]?.text).toBe(
				"Draft created: From the card, end date needs a time zone",
			);
			expect(JSON.stringify(writes())).not.toContain("time_zone");
		});

		test("is set by the call the answer names, on a tool that lists the time zone", async () => {
			const { id } = cardOf(await tool("create_campaign", YEAR_END)).campaign;
			const { tools } = (await rpc(await send("tools/list"))).result;
			const settings = tools.find(
				(t: { name: string }) => t.name === "update_campaign_settings",
			);

			const saved = await tool("update_campaign_settings", {
				id,
				end_date: "2099-12-31",
				time_zone: "Asia/Manila",
			});

			expect(settings.inputSchema.properties).toHaveProperty("time_zone");
			expect(saved.isError).toBeUndefined();
			const shown = await tool("show_campaign_results", { id });
			expect(shown.structuredContent).toMatchObject({
				campaign: { endDate: "2099-12-31" },
			});
		});

		test("is still named when the story after it is refused", async () => {
			failNext("PATCH", /\/(blocks|content)$/);

			const created = await tool("create_campaign", YEAR_END);

			expect(created.structuredContent?.failedStep).toBe("page");
			expect(saidIn(created)).toContain(ZONE_ASKED);
		});
	},
);

const OWN_PAGE =
	"Donors give on the campaign's own page, so it needs no donation form, and its gift amounts can't be set from here.";

describe("on Platform", () => {
	beforeEach(async () => {
		await serve({ platform: true });
		return () => db.close();
	});

	test("a repeat keeps a goal the operator has since changed, and its card shows that one", async () => {
		const { id } = cardOf(await tool("create_campaign", YEAR_END)).campaign;
		await tool("update_campaign_settings", { id, goal: usd("15000.00") });

		const again = await tool("create_campaign", YEAR_END);

		expect(cardOf(again).campaign.goal).toEqual(usd("15000.00"));
	});

	test("creates, sets the goal and end date and the starter page, each write on the version the one before returned, and makes no form", async () => {
		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});

		expect(result.isError).toBeUndefined();
		expect(writes()).toEqual([
			{
				method: "POST",
				path: "/connector/v1/campaigns",
				body: { title: "Flood relief" },
			},
			{
				method: "PATCH",
				path: "/connector/v1/campaigns/cmp_1/settings",
				body: {
					goal: PRESET.goal,
					end_date: "2099-12-31",
					expected_version: "1",
				},
			},
			{
				method: "PATCH",
				path: "/connector/v1/campaigns/cmp_1/blocks",
				body: {
					blocks: [
						{ type: "title", text: "Flood relief" },
						{ type: "story", text: STORY },
						{ type: "hero", image_url: null },
						{ type: "goal-bar", goal: PRESET.goal },
					],
					expected_version: "2",
				},
			},
		]);
		expect(result.structuredContent).toEqual({
			campaign: {
				id: "cmp_1",
				title: "Flood relief",
				version: "3",
				status: "draft",
			},
			steps: [
				{ step: "create", status: "done" },
				{ step: "settings", status: "done" },
				{ step: "form", status: "skipped", detail: OWN_PAGE },
				{ step: "page", status: "done" },
			],
			failedStep: null,
			replayed: false,
			card: expect.any(Object),
		});
		expect(result.content[0]?.text.split("\n").slice(0, -1)).toEqual([
			`Created a draft campaign "Flood relief" for Hope Shelter from the emergency appeal preset: goal $30,000.00, ending Dec 31, 2099 and a starter story for the operator to replace. Donors can't see it until it's published.`,
			OWN_PAGE,
		]);
	});

	test("the same preset create again replays onto the first draft, overwrites nothing, and says no new draft was made", async () => {
		await tool("create_campaign", { title: "Flood relief", preset: PRESET });
		const story = "Our own words.";
		await tool("update_campaign_blocks", {
			id: "cmp_1",
			blocks: [
				{ type: "title", text: "Flood relief" },
				{ type: "story", text: story },
				{ type: "hero", image_url: null },
				{ type: "goal-bar", goal: PRESET.goal },
			],
		});
		deployment.calls.length = 0;

		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});

		expect(result.isError).toBeUndefined();
		expect(writes().filter((w) => w.method !== "GET")).toEqual([
			expect.objectContaining({
				method: "POST",
				path: "/connector/v1/campaigns",
			}),
		]);
		expect(result.structuredContent).toMatchObject({
			replayed: true,
			failedStep: null,
		});
		expect(result.content[0]?.text).toMatch(
			/^A draft campaign "Flood relief" already exists for Hope Shelter, so no new one was made\./,
		);
		expect(result.content[1]?.text).toBe("Already created: Flood relief");
	});

	test("the card's Create draft pressed again for the same title says the draft already exists", async () => {
		const args = {
			title: "Flood relief",
			theme: "emergency",
			goal: PRESET.goal,
			endDate: PRESET.end_date,
			suggestedAmounts: PRESET.suggested_amounts,
		};
		await tool("app_create_campaign", args);

		const again = await tool("app_create_campaign", args);

		expect(again.structuredContent).toMatchObject({ replayed: true });
		expect(again.content[1]?.text).toBe("Already created: Flood relief");
	});

	test("a preset with no suggested amounts is taken", async () => {
		const { suggested_amounts: _, ...preset } = PRESET;

		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset,
		});

		expect(result.isError).toBeUndefined();
		expect(result.structuredContent?.failedStep).toBeNull();
	});

	test("a failed step's advice on finishing the draft names no form tool", async () => {
		failNext("PATCH", /\/settings$/);

		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});

		const said = result.content[0]?.text.split("\n")[0];
		expect(said).toContain("update_campaign_settings");
		expect(said).toContain("update_campaign_blocks");
		expect(said).not.toMatch(/form/);
	});

	test.each([
		[
			"settings",
			"PATCH",
			/\/settings$/,
			["done", "failed", "skipped", "skipped"],
			"1",
		],
		["page", "PATCH", /\/blocks$/, ["done", "done", "skipped", "failed"], "2"],
	])(
		"a refused %s step answers with the draft as it stands and that step failed, and undoes nothing",
		async (step, method, path, statuses, version) => {
			failNext(method, path);

			const result = await tool("create_campaign", {
				title: "Flood relief",
				preset: PRESET,
			});

			expect(result.isError).toBeUndefined();
			expect(result.structuredContent).toMatchObject({
				campaign: {
					id: "cmp_1",
					title: "Flood relief",
					version,
					status: "draft",
				},
				failedStep: step,
			});
			const steps = result.structuredContent?.steps as {
				status: string;
				detail?: string;
			}[];
			expect(steps.map((s) => s.status)).toEqual(statuses);
			expect(steps.find((s) => s.status === "failed")?.detail).toBe(
				"Refused by the test.",
			);
			expect(result.content[0]?.text).toMatch(
				new RegExp(
					`^Partly created "Flood relief" for Hope Shelter: the ${step} step failed\\.`,
				),
			);
			expect(writes().filter((w) => path.test(w.path))).toHaveLength(1);
			expect(
				deployment.calls.some(
					(c) => c.method === "POST" && c.path.endsWith("/end"),
				),
			).toBe(false);
			deployment.intercept(null);
			const listed = await tool("list_campaigns");
			expect(listed.structuredContent?.data).toHaveLength(1);
		},
	);

	test("a step that failed is still on the card's list, and a card that can't be read leaves the create's answer", async () => {
		failNext("PATCH", /\/settings$/);
		const partly = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});
		expect(cardOf(partly).readiness).toContainEqual(
			expect.objectContaining({ id: "goal", done: false }),
		);

		failNext("GET", /\/results$/, 500, "server_error");
		const bare = await tool("create_campaign", { title: "Winter coats" });
		expect(bare.isError).toBeUndefined();
		expect(bare.structuredContent).toMatchObject({ title: "Winter coats" });
		expect(bare.structuredContent).not.toHaveProperty("card");
	});

	test("a refused create is today's error, with nothing else tried", async () => {
		failNext("POST", /\/campaigns$/);

		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});

		expect(result.isError).toBe(true);
		expect(deployment.calls).toHaveLength(1);
	});

	test("a seventh suggested amount is refused before anything is sent", async () => {
		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: {
				...PRESET,
				suggested_amounts: ["5", "10", "25", "50", "100", "250", "500"].map(
					(n) => usd(`${n}.00`),
				),
			},
		});

		expect(result.isError).toBe(true);
		expect(deployment.calls).toEqual([]);
	});

	test("without a preset, create_campaign sends the title alone and answers as before", async () => {
		const result = await tool("create_campaign", { title: "Flood relief" });

		expect(writes()).toEqual([
			{
				method: "POST",
				path: "/connector/v1/campaigns",
				body: { title: "Flood relief" },
			},
		]);
		expect(result.structuredContent).toMatchObject({
			id: "cmp_1",
			title: "Flood relief",
			status: "draft",
		});
		expect(result.content[1]?.text).toBe("Draft created: Flood relief");
	});
});

describe("on Standalone", () => {
	test("the content release answers blocks replaced, so the story goes in as content, and the campaign's own form is left alone", async () => {
		await serve({ platform: false, actions: CONTENT_ACTIONS });

		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});

		expect(result.structuredContent?.failedStep).toBeNull();
		expect(writes()).toEqual([
			expect.objectContaining({
				method: "POST",
				path: "/connector/v1/campaigns",
			}),
			{
				method: "PATCH",
				path: "/connector/v1/campaigns/cmp_1/settings",
				body: { goal: PRESET.goal, end_date: "2099-12-31" },
			},
			{
				method: "PATCH",
				path: "/connector/v1/campaigns/cmp_1/settings",
				body: { goal: PRESET.goal },
			},
			{
				method: "PATCH",
				path: "/connector/v1/campaigns/cmp_1/content",
				body: { story: storyDocument(STORY) },
			},
		]);
		db.close();
	});

	test("a page that shows blocks but whose block edit answers 422 replaced gets the story as content", async () => {
		await serve({ platform: false });
		failNext("PATCH", /\/blocks$/, 422, "replaced");

		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});

		expect(result.structuredContent?.failedStep).toBeNull();
		expect(writes().slice(-2)).toEqual([
			expect.objectContaining({ path: "/connector/v1/campaigns/cmp_1/blocks" }),
			{
				method: "PATCH",
				path: "/connector/v1/campaigns/cmp_1/content",
				body: { story: storyDocument(STORY) },
			},
		]);
		db.close();
	});

	test("a block release gets the story as text blocks after the page's first block", async () => {
		await serve({ platform: false });

		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});

		expect(result.structuredContent?.failedStep).toBeNull();
		expect(writes().at(-1)).toEqual({
			method: "PATCH",
			path: "/connector/v1/campaigns/cmp_1/blocks",
			body: {
				blocks: [
					{ type: "hero", heading: "Support our work", subheading: null },
					...STORY.split("\n\n").map((body) => ({ type: "text", body })),
					{ type: "goal_meter" },
					{ type: "donate_form", form_id: "frm_2" },
				],
			},
		});
		db.close();
	});

	test("a site that doesn't serve settings skips that step and says why", async () => {
		await serve({
			platform: false,
			actions: CONTENT_ACTIONS.filter((a) => a !== "campaigns.update_settings"),
		});

		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});

		const steps = result.structuredContent?.steps as {
			step: string;
			status: string;
			detail?: string;
		}[];
		expect(steps[1]).toEqual({
			step: "settings",
			status: "skipped",
			detail: expect.stringContaining("goal or end date"),
		});
		expect(result.structuredContent?.failedStep).toBeNull();
		db.close();
	});

	test("the answer's first line names only the steps that finished", async () => {
		await serve({
			platform: false,
			actions: CONTENT_ACTIONS.filter((a) => a !== "campaigns.update_settings"),
		});

		const result = await tool("create_campaign", {
			title: "Flood relief",
			preset: PRESET,
		});

		const [first, second] = (result.content[0]?.text ?? "").split("\n");
		expect(first).toBe(
			`Created a draft campaign "Flood relief" for Hope Shelter from the emergency appeal preset: a starter story for the operator to replace. Donors can't see it until it's published.`,
		);
		expect(second).toMatch(/^Skipped the settings step: /);
		db.close();
	});
});
