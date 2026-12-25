import {
	type ActionName,
	type DeploymentClient,
	DeploymentFailed,
	DeploymentRejected,
	NeedsUpdate,
	Unreachable,
} from "../deployment";
import { formatDate, formatMoney } from "../format";
import {
	type Money,
	storyDocument,
	THEMES,
	type ThemeName,
} from "../presets/themes";
import { endDateOf, goalOf, hasStory } from "./campaign-fields";
import { type Body, bodyOf, isBody } from "./read-pages";
import type { ToolConnection } from "./run-tool";
import { ToolRefusal } from "./spec";

export type Preset = {
	theme: ThemeName;
	goal: Money;
	/** YYYY-MM-DD */
	end_date: string;
	/** At most six. Not sent on: no site sets a campaign's amounts through the connector. */
	suggested_amounts: Money[];
};

export const PRESET_STEPS = ["create", "settings", "form", "page"] as const;
export type PresetStep = (typeof PRESET_STEPS)[number];

export type PresetStepResult = {
	step: PresetStep;
	status: "done" | "failed" | "skipped";
	detail?: string;
};

export type PresetCreated = {
	campaign: { id: string; title: string; version?: string; status: string };
	steps: PresetStepResult[];
	failedStep: PresetStep | null;
	/** The site answered the create with a draft an earlier call under this title made. */
	replayed: boolean;
	/** The preset's end date (YYYY-MM-DD) when it isn't set: the site takes it only with a time zone, which the operator chooses. */
	openEndDate?: string;
};

export type DeploymentDeps = {
	connection: ToolConnection;
	client: Pick<DeploymentClient, "call">;
};

/** A campaign's version as Platform shows it (digits as a string), or undefined where the deployment shows none. */
export const versionOf = (campaign: Body): string | undefined =>
	typeof campaign.version === "string" ? campaign.version : undefined;
const versioned = (campaign: Body) => {
	const version = versionOf(campaign);
	return version === undefined ? {} : { expected_version: version };
};

/** A failure one step can end on; anything else (a refused key, a moved site) ends the call. */
export const isStepFailure = (error: unknown): boolean =>
	error instanceof DeploymentRejected ||
	error instanceof DeploymentFailed ||
	error instanceof Unreachable ||
	error instanceof NeedsUpdate;

export function failureDetail(error: unknown): string {
	if (error instanceof Unreachable)
		return "The site didn't answer, so this step may or may not have been saved.";
	if (error instanceof NeedsUpdate)
		return "The site can't do this through the connector yet.";
	const problem =
		error instanceof DeploymentRejected || error instanceof DeploymentFailed
			? error.problem
			: null;
	return problem?.detail ?? problem?.title ?? "The site refused this step.";
}

// Standalone keeps the zone a campaign's end day ends in. It refuses a first
// end date sent without one, and saves nothing else in that edit.
const asksForTimeZone = (error: unknown): boolean =>
	error instanceof DeploymentRejected &&
	error.status === 422 &&
	error.problem?.errors?.some((e) => e.path === "time_zone") === true;

class StepSkipped extends Error {
	override readonly name = "StepSkipped";
}

// No site lets the connector touch a campaign's own form: Standalone answers an
// edit with 409 `page_owned`, and Platform refuses a new form that names a campaign.
const NO_FORM_NEEDED =
	"Donors give on the campaign's own page, so it needs no donation form, and its gift amounts can't be set from here.";

/**
 * Creates a draft campaign and dresses it from `preset`, composing the
 * deployment's own writes: the create, the goal and end date, then the theme's
 * starter page. Each campaign write carries the version the one before it
 * returned. Where the site asks which time zone the end date is in, the goal
 * goes in without it and the date is reported as `openEndDate`, never sent with
 * a zone chosen here. A failure on the create throws as a plain create's would;
 * one after it ends the run there and is reported in the result, the draft left
 * as it stands (donors can't see it).
 * A create the site replays onto a campaign that is no longer a draft throws
 * a ToolRefusal and writes nothing; onto a draft, it fills in only what that
 * draft still lacks.
 */
export async function createCampaignWithPreset(
	deps: DeploymentDeps,
	title: string,
	preset: Preset,
): Promise<PresetCreated> {
	const { connection, client } = deps;
	const serves = (action: ActionName) =>
		connection.actions === null || connection.actions.includes(action);

	const created = await client.call(connection, "campaigns.create", { title });
	let campaign = bodyOf(created.body);
	const id = String(campaign.id);
	// A replayed create answers with the campaign as it was first made, by an
	// earlier call under the same title. Only a draft is dressed, and only
	// where it is still empty, so the operator's own changes since stand.
	const replayed = created.status === 200;
	if (replayed) {
		campaign = bodyOf(
			(await client.call(connection, "campaigns.get", { id })).body,
		);
		if (campaign.status !== "draft") {
			throw new ToolRefusal(
				"rejected",
				`A campaign titled "${title}" already exists and is no longer a draft, so nothing was changed. Create the new one under another title, or edit that campaign.`,
				"A campaign with this title already exists and is no longer a draft, so nothing was changed. Open it from your campaigns.",
			);
		}
	}

	let openEndDate: string | undefined;
	// A step resolves with a detail when it did only part of its write, except
	// where the end date needs a time zone: `openEndDate` says that.
	const run: Record<
		Exclude<PresetStep, "create" | "form">,
		() => Promise<string | undefined>
	> = {
		settings: async () => {
			if (!serves("campaigns.update_settings"))
				throw new StepSkipped(
					"This site doesn't set a campaign's goal or end date through the connector.",
				);
			const unset = {
				...(replayed && goalOf(campaign) ? {} : { goal: preset.goal }),
				...(replayed && endDateOf(campaign)
					? {}
					: { end_date: preset.end_date }),
			};
			if (Object.keys(unset).length === 0)
				throw new StepSkipped(
					"The campaign already has a goal and an end date, so they were left as they are.",
				);
			const save = async (settings: Body) => {
				const answer = await client.call(
					connection,
					"campaigns.update_settings",
					{ id, ...settings, ...versioned(campaign) },
				);
				campaign = bodyOf(answer.body);
			};
			try {
				await save(unset);
			} catch (error) {
				// a site that asks for a zone never replays a create, so the goal is
				// always still to be set there
				if (!("goal" in unset) || !asksForTimeZone(error)) throw error;
				await save({ goal: preset.goal });
				openEndDate = preset.end_date;
				return undefined;
			}
			if (!("goal" in unset))
				return "Set the end date only: the campaign already had a goal.";
			if (!("end_date" in unset))
				return "Set the goal only: the campaign already had an end date.";
			return undefined;
		},
		page: async () => {
			if (replayed && hasStory(campaign))
				throw new StepSkipped(
					"The campaign's page already has a story, so it was left as it is.",
				);
			campaign = await starterPage(deps, serves, campaign, id, preset.theme);
			return undefined;
		},
	};

	const steps: PresetStepResult[] = [{ step: "create", status: "done" }];
	let failedStep: PresetStep | null = null;
	for (const step of ["settings", "form", "page"] as const) {
		if (step === "form") {
			steps.push({ step, status: "skipped", detail: NO_FORM_NEEDED });
			continue;
		}
		if (failedStep !== null) {
			steps.push({
				step,
				status: "skipped",
				detail: `Not tried: the ${failedStep} step failed.`,
			});
			continue;
		}
		try {
			const detail = await run[step]();
			steps.push({
				step,
				status: "done",
				...(detail === undefined ? {} : { detail }),
			});
		} catch (error) {
			if (error instanceof StepSkipped) {
				steps.push({ step, status: "skipped", detail: error.message });
			} else if (isStepFailure(error)) {
				failedStep = step;
				steps.push({ step, status: "failed", detail: failureDetail(error) });
			} else throw error;
		}
	}

	const version = versionOf(campaign);
	return {
		campaign: {
			id,
			title: typeof campaign.title === "string" ? campaign.title : title,
			...(version === undefined ? {} : { version }),
			status: typeof campaign.status === "string" ? campaign.status : "draft",
		},
		steps,
		failedStep,
		replayed,
		...(openEndDate === undefined ? {} : { openEndDate }),
	};
}

const MAX_FORM_PAGES = 50;

export async function findCampaignForm(
	{ connection, client }: DeploymentDeps,
	campaignId: string,
): Promise<Body | null> {
	let cursor: string | undefined;
	for (let page = 0; page < MAX_FORM_PAGES; page++) {
		const answer = bodyOf(
			(
				await client.call(connection, "forms.list", {
					limit: 100,
					...(cursor === undefined ? {} : { cursor }),
				})
			).body,
		);
		const data = Array.isArray(answer.data) ? answer.data : [];
		const found = data.find(
			(f): f is Body => isBody(f) && f.campaign_id === campaignId,
		);
		if (found) return found;
		if (typeof answer.next_cursor !== "string") return null;
		cursor = answer.next_cursor;
	}
	return null;
}

// The theme's story on the campaign's page: as blocks where the site edits
// blocks, or as content where it answers that blocks were replaced.
async function starterPage(
	{ connection, client }: DeploymentDeps,
	serves: (action: ActionName) => boolean,
	campaign: Body,
	id: string,
	theme: ThemeName,
): Promise<Body> {
	const story = THEMES[theme].story;
	const asContent = async () =>
		bodyOf(
			(
				await client.call(connection, "campaigns.update_content", {
					id,
					story: storyDocument(story),
					// Standalone's content action takes no version.
					...(connection.platform ? versioned(campaign) : {}),
				})
			).body,
		);
	if (serves("campaigns.update_blocks") && Array.isArray(campaign.blocks)) {
		try {
			const answer = await client.call(connection, "campaigns.update_blocks", {
				id,
				blocks: withStory(campaign.blocks, story),
				...versioned(campaign),
			});
			return bodyOf(answer.body);
		} catch (error) {
			const replaced =
				error instanceof DeploymentRejected &&
				error.status === 422 &&
				error.problem?.code === "replaced";
			if (!replaced) throw error;
			return asContent();
		}
	}
	if (serves("campaigns.update_content")) return asContent();
	throw new StepSkipped(
		"This site doesn't edit a campaign's page through the connector.",
	);
}

// Platform's page holds one `story` block of plain text; a block release's
// story is `text` blocks, one per paragraph, after the page's first block.
function withStory(blocks: unknown[], story: string): unknown[] {
	if (blocks.some((b) => isBody(b) && b.type === "story")) {
		return blocks.map((b) =>
			isBody(b) && b.type === "story" ? { ...b, text: story } : b,
		);
	}
	const kept = blocks.filter((b) => !(isBody(b) && b.type === "text"));
	const paragraphs = story
		.split("\n\n")
		.map((body) => ({ type: "text", body }));
	return [...kept.slice(0, 1), ...paragraphs, ...kept.slice(1)];
}

const STEP_TOOLS: Record<Exclude<PresetStep, "create" | "form">, string> = {
	settings: "update_campaign_settings",
	page: "update_campaign_blocks or update_campaign_content",
};

/** What the chat reads of a preset create: what was made, and after a failure or an end date that needs a time zone, what is left to do and with which tool. */
export function presetCreatedText(
	created: PresetCreated,
	preset: Preset,
	org: string,
	locale: string,
): string {
	const { campaign, steps, failedStep, replayed, openEndDate } = created;
	const lines: string[] = [];
	const exists = `A draft campaign "${campaign.title}" already exists for ${org}, so no new one was made.`;
	if (failedStep === null) {
		// a step that did only part of its write says so on its own line
		const done = (step: PresetStep) =>
			steps.some(
				(s) => s.step === step && s.status === "done" && s.detail === undefined,
			);
		const made = [
			...(done("settings")
				? [
						`goal ${formatMoney(preset.goal.amount, preset.goal.currency, locale)}`,
						...(openEndDate === undefined
							? [`ending ${formatDate(preset.end_date, locale)}`]
							: []),
					]
				: []),
			...(done("page") ? ["a starter story for the operator to replace"] : []),
		];
		const listed =
			made.length < 2
				? made.join("")
				: `${made.slice(0, -1).join(", ")} and ${made.at(-1)}`;
		const from = `the ${THEMES[preset.theme].label.toLowerCase()} preset`;
		const unseen = "Donors can't see it until it's published.";
		if (!replayed) {
			lines.push(
				`Created a draft campaign "${campaign.title}" for ${org} from ${from}${listed === "" ? "" : `: ${listed}`}. ${unseen}`,
			);
		} else if (listed !== "") {
			lines.push(
				`${exists} Filled in what it was missing from ${from}: ${listed}. ${unseen}`,
			);
		} else {
			const changed = steps.some(
				(s) => s.step !== "create" && s.status === "done",
			);
			lines.push(
				changed
					? `${exists} ${unseen}`
					: `${exists} Nothing on it was changed.`,
			);
		}
		for (const s of steps) {
			if (s.step !== "create" && s.detail !== undefined)
				lines.push(
					s.status === "done" || s.step === "form"
						? s.detail
						: `Skipped the ${s.step} step: ${s.detail}`,
				);
		}
	} else {
		const failed = steps.find((s) => s.step === failedStep);
		// the failed step and the ones after it, never tried
		const left = steps
			.slice(steps.findIndex((s) => s.step === failedStep))
			.filter((s) => s.step !== "form")
			.map(
				(s) =>
					`${s.step} with ${STEP_TOOLS[s.step as keyof typeof STEP_TOOLS]}`,
			);
		const lead = replayed
			? `${exists} Filling in what it lacked stopped: the ${failedStep} step failed.`
			: `Partly created "${campaign.title}" for ${org}: the ${failedStep} step failed.`;
		lines.push(
			`${lead} ${failed?.detail ?? ""} The draft exists, donors can't see it, and nothing was undone. Finish it by setting the ${left.join(", then ")}.`,
		);
	}
	if (openEndDate !== undefined) {
		lines.push(
			`The end date, ${formatDate(openEndDate, locale)}, isn't set: the site needs the time zone that day ends in. Ask the operator which one, and never choose it for them, since it sets the hour the campaign closes. Then call update_campaign_settings with end_date ${openEndDate} and time_zone together.`,
		);
	}
	lines.push(JSON.stringify(created));
	return lines.join("\n");
}
