import { expect, test } from "vitest";
import type { ActionName } from "../deployment";
import { parseOrigin } from "../deployment/origin";
import { storyDocument, THEMES } from "../presets/themes";
import { Secret } from "../secret";
import type { LocalCall } from "./spec";
import { campaignsData, editorData, resultsData } from "./widget-data";

const origin = parseOrigin("https://give.example.org");
if (!origin) throw new Error("bad origin");
const usd = (amount: string) => ({ amount, currency: "USD" });
const DAY_MS = 86_400_000;
const daysAgo = (n: number) =>
	new Date(Date.now() - n * DAY_MS).toISOString().slice(0, 10);

/** A LocalCall whose deployment answers each action from `answers`, recording what it was sent. */
function scripted(
	answers: Partial<
		Record<ActionName, (input: Record<string, unknown>) => unknown>
	>,
) {
	const sent: { action: ActionName; input: Record<string, unknown> }[] = [];
	const call = {
		connection: {
			userId: "user_1",
			origin,
			orgName: "Give",
			actions: Object.keys(answers) as ActionName[],
			platform: true,
			key: new Secret("bgk_test"),
			createdAt: new Date(),
		},
		locale: "en-US",
		input: {},
		client: {
			async call(
				_: unknown,
				action: ActionName,
				input: Record<string, unknown>,
			) {
				sent.push({ action, input });
				const answer = answers[action];
				if (!answer) throw new Error(`unexpected ${action}`);
				return { status: 200, body: answer(input) };
			},
		},
		drafts: { get: async () => null },
		publicOrigin: "https://app.connect.better.giving",
		fetch,
	} as unknown as LocalCall;
	return { sent, call };
}

const gift = (amount: string, date: string) => ({ amount: usd(amount), date });

test("a campaign with more gifts than the read reaches shows no median, and its last two weeks come from a read of those weeks alone", async () => {
	const { sent, call } = scripted({
		"campaigns.get": () => ({
			id: "cmp_1",
			title: "Coats",
			status: "published",
		}),
		"results.summary": () => ({
			total: usd("90000.00"),
			donor_count: 700,
			gift_count: 900,
		}),
		"donations.list": ({ from, cursor }) =>
			from === undefined
				? {
						data: Array.from({ length: 100 }, () =>
							gift("10.00", "2025-01-01T00:00:00Z"),
						),
						next_cursor: String(Number(cursor ?? 0) + 1),
					}
				: {
						data: [gift("250.00", `${daysAgo(0)}T12:00:00Z`)],
						next_cursor: null,
					},
	});

	const data = await resultsData(call, "cmp_1");

	expect(data.medianGift).toBeNull();
	expect(data.averageGift).toEqual(usd("100.00"));
	expect(data.daily.at(-1)).toEqual({ date: daysAgo(0), total: usd("250.00") });
	expect(
		sent
			.filter(
				(s) => s.action === "donations.list" && s.input.from !== undefined,
			)
			.map((s) => s.input),
	).toEqual([{ campaign_id: "cmp_1", from: daysAgo(13), limit: 100 }]);
});

test("an ended campaign's leftover draft isn't offered to publish", async () => {
	const { call } = scripted({
		"campaigns.get": () => ({ id: "cmp_1", title: "Coats", status: "ended" }),
		"results.summary": () => ({
			total: usd("0.00"),
			donor_count: 0,
			gift_count: 0,
		}),
		"donations.list": () => ({ data: [], next_cursor: null }),
	});
	call.drafts.get = async () => ({
		userId: "user_1",
		origin,
		campaignId: "cmp_1",
		settings: { goal: usd("5000.00") },
		page: null,
		pageKind: null,
		baseVersion: "3",
		updatedAt: new Date(),
		revision: 1,
	});

	const data = await resultsData(call, "cmp_1");

	expect(data.pendingDraft).toBe(false);
});

test("the editor carries a live campaign's draft revision, and none for an ended campaign's leftover", async () => {
	const status = { value: "published" };
	const { call } = scripted({
		"campaigns.get": () => ({
			id: "cmp_1",
			title: "Coats",
			status: status.value,
		}),
	});
	call.drafts.get = async () => ({
		userId: "user_1",
		origin,
		campaignId: "cmp_1",
		settings: null,
		page: [],
		pageKind: "blocks",
		baseVersion: "3",
		updatedAt: new Date(),
		revision: 917,
	});

	const live = await editorData(call, "cmp_1");
	status.value = "ended";
	const ended = await editorData(call, "cmp_1");

	expect(live.draftRevision).toBe(917);
	expect(ended.draftRevision).toBeNull();
});

test("a campaign whose gifts all fit in the read shows their median", async () => {
	const { call } = scripted({
		"campaigns.get": () => ({
			id: "cmp_1",
			title: "Coats",
			status: "published",
		}),
		"results.summary": () => ({
			total: usd("60.00"),
			donor_count: 3,
			gift_count: 3,
		}),
		"donations.list": () => ({
			data: [
				gift("10.00", "2025-01-01T00:00:00Z"),
				gift("20.00", "2025-01-02T00:00:00Z"),
				gift("30.00", "2025-01-03T00:00:00Z"),
			],
			next_cursor: null,
		}),
	});

	const data = await resultsData(call, "cmp_1");

	expect(data.medianGift).toEqual(usd("20.00"));
});

const NO_GIFTS = {
	"results.summary": () => ({
		total: usd("0.00"),
		donor_count: 0,
		gift_count: 0,
	}),
	"donations.list": () => ({ data: [], next_cursor: null }),
};
const draft = (page: Record<string, unknown>) => ({
	id: "cmp_1",
	title: "Coats",
	status: "draft",
	...page,
});
const PHOTO = "https://cdn.better.giving/u/coats.jpg";
const STARTER = THEMES.capital.story;

test.each([
	[
		"a starter story, as blocks",
		{ blocks: [{ type: "story", text: STARTER }] },
		{ url: null, theme: "capital" },
		[],
	],
	[
		"a starter story, as content",
		{ content: { story: storyDocument(STARTER) } },
		{ url: null, theme: "capital" },
		[],
	],
	[
		"a story emptied in the editor",
		{
			content: { story: { type: "doc", content: [{ type: "paragraph" }] } },
		},
		{ url: null, theme: null },
		[],
	],
	[
		"a story the operator has edited",
		{ blocks: [{ type: "story", text: `${STARTER} We bought the land.` }] },
		{ url: null, theme: null },
		["page"],
	],
	[
		"no story yet",
		{ blocks: [{ type: "story", text: "" }] },
		{ url: null, theme: null },
		[],
	],
	[
		"a photo on its hero block",
		{
			blocks: [
				{ type: "story", text: STARTER },
				{ type: "hero", image_url: PHOTO },
			],
		},
		{ url: PHOTO, theme: null },
		["photo"],
	],
	[
		"a photo the site names by id alone",
		{ content: { story: storyDocument(STARTER), hero: { imageId: "img_1" } } },
		{ url: null, theme: null },
		["photo"],
	],
])("a draft with %s", async (_, page, picture, ready) => {
	const { call } = scripted({
		"campaigns.get": () => draft(page),
		...NO_GIFTS,
	});

	const data = await resultsData(call, "cmp_1");

	expect(data.picture).toMatchObject(picture);
	const done = data.readiness.filter((r) => r.done).map((r) => r.id);
	expect(done).toEqual(ready);
});

test("a campaign's card in the list shows the photo on its hero block, its goal and its end date", async () => {
	const { call } = scripted({
		"campaigns.list": () => ({ data: [draft({})], next_cursor: null }),
		"campaigns.get": () =>
			draft({
				goal: usd("12000.00"),
				end_date: "2026-12-31",
				blocks: [{ type: "hero", image_url: PHOTO }],
			}),
		...NO_GIFTS,
	});

	const data = await campaignsData(call);

	expect(data.campaigns[0]).toMatchObject({
		goal: usd("12000.00"),
		endDate: "2026-12-31",
		imageUrl: PHOTO,
	});
});
