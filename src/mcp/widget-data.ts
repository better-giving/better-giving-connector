import { z } from "zod";
import { THEME_NAMES, THEMES, type ThemeName } from "../presets/themes";
import {
	type CampaignCreateData,
	type CampaignEditorData,
	type CampaignResultsData,
	type CampaignsData,
	MAX_CAMPAIGNS,
	type PhotoData,
} from "../widgets/model";
import {
	isLive,
	pendingDraft,
	readCampaign,
	withDraftGoal,
} from "./campaign-drafts";
import {
	endDateOf,
	goalOf,
	hasPhoto,
	hasStory,
	photoUrlOf,
	starterThemeOf,
} from "./campaign-fields";
import { findCampaignForm, versionOf } from "./campaign-presets";
import { publishModel } from "./publish-switch";
import {
	type Body,
	bodyOf,
	isBody,
	readPages,
	readPagesCapped,
} from "./read-pages";
import { readHistory } from "./recommend-tool";
import { recommend } from "./recommendations";
import type { LocalCall } from "./spec";

// What each widget's render tool answers: read from the deployment's actions
// and shaped as src/widgets/model.ts says. A field a deployment leaves out is
// null, never invented.

const DAY_MS = 86_400_000;
const DEFAULT_CURRENCY = "USD";

/**
 * Where a widget's `<img>` may load from: this service, and the stores that
 * hold campaign photos, Platform's own and Vercel Blob.
 */
export const imageOrigins = (call: Pick<LocalCall, "publicOrigin">) => [
	call.publicOrigin,
	"https://cdn.better.giving",
	"https://*.public.blob.vercel-storage.com",
];

const str = (value: unknown): string | null =>
	typeof value === "string" ? value : null;
const money = (value: unknown) => {
	const parsed = z
		.object({ amount: z.string(), currency: z.string().length(3) })
		.safeParse(value);
	return parsed.success ? parsed.data : null;
};
const day = (value: unknown): string | null => {
	const text = str(value);
	return text !== null && /^\d{4}-\d{2}-\d{2}/.test(text)
		? text.slice(0, 10)
		: null;
};
const url = (value: unknown): string | null => {
	const text = str(value);
	if (text === null) return null;
	try {
		const parsed = new URL(text);
		return parsed.protocol === "https:" || parsed.protocol === "http:"
			? parsed.href
			: null;
	} catch {
		return null;
	}
};
const version = (campaign: Body): string | null => versionOf(campaign) ?? null;
const status = (campaign: Body): "draft" | "published" | "ended" =>
	campaign.status === "published" || campaign.status === "ended"
		? campaign.status
		: "draft";
const zero = (currency: string) => ({ amount: "0.00", currency });

const call = async (
	{ connection, client }: LocalCall,
	action: Parameters<LocalCall["client"]["call"]>[1],
	input: Record<string, unknown> = {},
): Promise<Body> => bodyOf((await client.call(connection, action, input)).body);

const serves = ({ connection }: LocalCall, action: string) =>
	connection.actions === null ||
	(connection.actions as readonly string[]).includes(action);

const cents = (m: { amount: string }) => Math.round(Number(m.amount) * 100);
const fromCents = (c: number, currency: string) => ({
	amount: (c / 100).toFixed(2),
	currency,
});

// --- show_campaigns ---------------------------------------------------------

export async function campaignsData(
	c: LocalCall,
	filter?: "draft" | "published" | "ended",
): Promise<CampaignsData> {
	const list = await call(c, "campaigns.list", {
		limit: MAX_CAMPAIGNS,
		...(filter === undefined ? {} : { status: filter }),
	});
	const items = (Array.isArray(list.data) ? list.data : [])
		.filter(isBody)
		.slice(0, MAX_CAMPAIGNS);
	const campaigns = await Promise.all(
		items.map(async (item) => {
			const id = String(item.id);
			const [full, results] = await Promise.all([
				call(c, "campaigns.get", { id }),
				call(c, "results.summary", { campaign_id: id }),
			]);
			const goal = money(goalOf(full));
			const raised =
				money(results.total) ?? zero(goal?.currency ?? DEFAULT_CURRENCY);
			const donors =
				typeof results.donor_count === "number" ? results.donor_count : 0;
			return {
				id,
				title: String(item.title),
				status: status(item),
				goal,
				raised,
				donors,
				endDate: day(endDateOf(full)),
				imageUrl: url(photoUrlOf(full)),
				url: status(item) === "draft" ? null : url(item.public_url),
			};
		}),
	);
	return {
		currency: campaigns[0]?.raised.currency ?? DEFAULT_CURRENCY,
		imageOrigins: imageOrigins(c),
		campaigns,
	};
}

// --- show_campaign_results --------------------------------------------------

const giftItem = z.looseObject({
	amount: z.looseObject({ amount: z.string(), currency: z.string() }),
	date: z.string(),
});

export async function resultsData(
	c: LocalCall,
	id: string,
): Promise<CampaignResultsData> {
	const campaign = await readCampaign(c, id);
	const [model, results] = await Promise.all([
		c.connection.platform ? null : publishModel(c, campaign),
		call(c, "results.summary", { campaign_id: id }),
	]);
	const goal = money(goalOf(campaign));
	const endDate = day(endDateOf(campaign));
	const currency =
		money(results.total)?.currency ?? goal?.currency ?? DEFAULT_CURRENCY;
	const raised = money(results.total) ?? zero(currency);
	const today = Date.now() - (Date.now() % DAY_MS);
	const days = Array.from({ length: 14 }, (_, i) =>
		new Date(today - (13 - i) * DAY_MS).toISOString().slice(0, 10),
	);
	const [all, recent] = await Promise.all([
		readPagesCapped(c, "donations.list", { campaign_id: id }, giftItem),
		readPages(
			c,
			"donations.list",
			{ campaign_id: id, from: days[0] },
			giftItem,
		),
	]);

	// a median of the gifts read is no median of the campaign when more remain
	const amounts = all.complete
		? all.items.map((g) => cents(g.amount)).sort((a, b) => a - b)
		: [];
	const mid = Math.floor(amounts.length / 2);
	const median =
		amounts.length === 0
			? null
			: amounts.length % 2 === 1
				? (amounts[mid] ?? 0)
				: Math.round(((amounts[mid - 1] ?? 0) + (amounts[mid] ?? 0)) / 2);
	const giftCount =
		typeof results.gift_count === "number"
			? results.gift_count
			: all.items.length;
	const average =
		giftCount === 0 ? null : Math.round(cents(raised) / giftCount);

	const daily = days.map((date) => {
		const total = recent
			.filter((g) => g.date.slice(0, 10) === date)
			.reduce((sum, g) => sum + cents(g.amount), 0);
		return { date, total: fromCents(total, currency) };
	});

	// Platform's campaign takes gifts on its own page, with no form to get ready
	const form =
		!c.connection.platform && serves(c, "forms.list")
			? await findCampaignForm(c, id)
			: undefined;
	const photo = hasPhoto(campaign);
	const starter = starterThemeOf(campaign);
	const readiness = [
		{ id: "photo", label: "A photo is added", done: photo },
		{ id: "goal", label: "A goal is set", done: goal !== null },
		{ id: "end_date", label: "An end date is set", done: endDate !== null },
		{
			id: "page",
			// the starter story is prompts in brackets, and donors would read them
			label:
				starter === null
					? "The page has its story"
					: "The starter story is replaced",
			done: starter === null && hasStory(campaign),
		},
		...(form === undefined
			? []
			: [
					{
						id: "form",
						label: "A donation form is ready",
						done: form !== null,
					},
				]),
	];
	const programs = (Array.isArray(campaign.programs) ? campaign.programs : [])
		.filter(isBody)
		.map((p) => ({ id: String(p.id), name: String(p.name ?? p.id) }));
	return {
		campaign: {
			id,
			title: String(campaign.title ?? ""),
			status: status(campaign),
			goal,
			endDate,
			url: status(campaign) === "draft" ? null : url(campaign.public_url),
			version: version(campaign),
		},
		...(status(campaign) === "draft" && {
			picture: {
				url: url(photoUrlOf(campaign)),
				theme: photo ? null : starter,
				origins: imageOrigins(c),
			},
		}),
		raised,
		donors: typeof results.donor_count === "number" ? results.donor_count : 0,
		giftCount,
		averageGift: average === null ? null : fromCents(average, currency),
		medianGift: median === null ? null : fromCents(median, currency),
		daily,
		readiness,
		programs,
		giftsGoTo: str(campaign.gifts_go_to),
		// a draft left behind by a campaign that has since ended never goes live
		pendingDraft: isLive(campaign) && (await pendingDraft(c, id)) !== null,
		...(model === "switch" && { publishSwitch: true }),
	};
}

// --- show_campaign_create ---------------------------------------------------

const plusDays = (days: number) =>
	new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

export async function createData(
	c: LocalCall,
	theme?: ThemeName,
): Promise<CampaignCreateData> {
	const recommendations = recommend(await readHistory(c), {
		locale: c.locale,
		platform: c.connection.platform,
		...(theme === undefined ? {} : { theme }),
	});
	const selected = theme ?? recommendations.theme.value;
	const year = new Date().getUTCFullYear();
	const presets = THEME_NAMES.map((name) => {
		const t = THEMES[name];
		// the selected card carries the tuned values a history supports
		const tuned = name === selected && recommendations.basedOnHistory;
		return {
			theme: name,
			title: `${t.label} ${year}`,
			goal: tuned ? recommendations.goal.value : t.goal,
			endDate: plusDays(tuned ? recommendations.endDays.value : t.endDays),
			suggestedAmounts: tuned
				? recommendations.suggestedAmounts.value
				: t.suggestedAmounts,
		};
	});
	return {
		presets,
		selected,
		recommendations,
		...(c.connection.platform && { noGiftAmounts: true }),
	};
}

// --- open_campaign_editor ---------------------------------------------------

export async function editorData(
	c: LocalCall,
	id: string,
): Promise<CampaignEditorData> {
	const campaign = await readCampaign(c, id);
	// a draft left behind by a campaign that has since ended never goes live
	const draft = isLive(campaign) ? await pendingDraft(c, id) : null;
	const asBlocks = Array.isArray(campaign.blocks);
	const page: CampaignEditorData["page"] =
		draft?.page != null && draft.page_kind === "blocks"
			? {
					pageKind: "blocks",
					blocks: withDraftGoal(draft.page, draft.settings) as never,
				}
			: draft?.page != null && draft.page_kind === "content"
				? { pageKind: "content", content: draft.page as never }
				: asBlocks
					? {
							pageKind: "blocks",
							blocks: withDraftGoal(
								campaign.blocks,
								draft?.settings ?? null,
							) as never,
						}
					: { pageKind: "content", content: bodyOf(campaign.content) };
	const form = serves(c, "forms.list") ? await findCampaignForm(c, id) : null;
	const amounts = Array.isArray(form?.suggested_amounts)
		? form.suggested_amounts.map(money).filter((m) => m !== null)
		: Array.isArray(form?.amounts)
			? form.amounts.flatMap((a) =>
					typeof a === "string"
						? [{ amount: a, currency: DEFAULT_CURRENCY }]
						: [],
				)
			: [];
	const images: Record<string, string> = {};
	for (const [key, value] of Object.entries(bodyOf(campaign.images))) {
		const link = url(value);
		if (link !== null) images[key] = link;
	}
	return {
		orgName: c.connection.orgName,
		campaign: {
			id,
			title: String(campaign.title ?? ""),
			status: status(campaign),
			version: version(campaign),
			url: status(campaign) === "draft" ? null : url(campaign.public_url),
		},
		page,
		pendingDraft: draft !== null,
		draftRevision: draft?.revision ?? null,
		draftsLiveEdits: c.connection.platform,
		...(!c.connection.platform &&
			isLive(campaign) &&
			campaign.has_unpublished_changes === true && { holdsLiveEdits: true }),
		// a site with the publish switch doesn't take a fund, and has no has_unpublished_changes
		...(status(campaign) === "draft" &&
			(c.connection.platform ||
				typeof campaign.has_unpublished_changes === "boolean") && {
				publishPicksFund: true,
			}),
		formAmounts: amounts,
		imageOrigins: imageOrigins(c),
		images,
	};
}

// --- show_photo -------------------------------------------------------------

export async function photoData(
	c: LocalCall,
	id: string,
	file: PhotoData["file"],
): Promise<PhotoData> {
	const campaign = await readCampaign(c, id);
	const title = String(campaign.title ?? "");
	const hero = bodyOf(campaign.hero);
	const current = url(photoUrlOf(campaign));
	return {
		campaign: { id, title },
		current: current === null ? null : { url: current, alt: str(hero.alt) },
		file,
		suggestedAlt: title === "" ? "" : `Photo for ${title}`,
		uploadUrl: null,
		canUpload: serves(c, "photos.upload_link"),
		// an older Standalone site holds a live campaign's new photo until the next publish
		live:
			isLive(campaign) &&
			(c.connection.platform ||
				typeof campaign.has_unpublished_changes !== "boolean"),
		imageOrigins: imageOrigins(c),
	};
}
