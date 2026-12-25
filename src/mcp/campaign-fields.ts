import { THEME_NAMES, THEMES, type ThemeName } from "../presets/themes";
import { type Body, bodyOf, isBody } from "./read-pages";

// One campaign's facts, read out of `campaigns.get` wherever its deployment
// puts them: Platform and the content release answer the goal and end date at
// the top of the campaign, the block release under `settings`.

const setting = (campaign: Body, key: "goal" | "end_date"): unknown =>
	campaign[key] ?? bodyOf(campaign.settings)[key];

export const goalOf = (campaign: Body): unknown => setting(campaign, "goal");
export const endDateOf = (campaign: Body): unknown =>
	setting(campaign, "end_date");

const blocksOf = (campaign: Body): Body[] =>
	(Array.isArray(campaign.blocks) ? campaign.blocks : []).filter(isBody);

/**
 * The address of the campaign's photo: named on the campaign, or on
 * Platform's `hero` block. The content release names its photo by id alone,
 * so there this is null; `hasPhoto` still tells.
 */
export const photoUrlOf = (campaign: Body): unknown =>
	campaign.image_url ??
	bodyOf(campaign.hero).url ??
	blocksOf(campaign).find((b) => b.type === "hero")?.image_url ??
	null;

export const hasPhoto = (campaign: Body): boolean =>
	photoUrlOf(campaign) !== null || bodyOf(campaign.content).hero != null;

/** A story block with text, any text block, or a content story. */
export const hasStory = (campaign: Body): boolean =>
	blocksOf(campaign).some(
		(b) =>
			b.type === "text" ||
			(b.type === "story" && typeof b.text === "string" && b.text !== ""),
	) || documentText(bodyOf(campaign.content).story) !== "";

// Every text node of a rich-text document, in order.
function documentText(node: unknown): string {
	if (!isBody(node)) return "";
	if (typeof node.text === "string") return node.text;
	return Array.isArray(node.content)
		? node.content.map(documentText).join("")
		: "";
}

const storyText = (campaign: Body): string => {
	const story = bodyOf(campaign.content).story;
	if (story != null) return documentText(story);
	return blocksOf(campaign)
		.flatMap((b) =>
			b.type === "story" ? [b.text] : b.type === "text" ? [b.body] : [],
		)
		.filter((text) => typeof text === "string")
		.join("");
};

// A site may keep a paragraph break its own way.
const unspaced = (text: string) => text.replace(/\s+/g, "");

/**
 * The preset whose starter story the page still holds word for word, or null
 * when it has no story or the operator has replaced any of it. No deployment
 * stores the theme a campaign was made from; the story is the one trace of it.
 */
export function starterThemeOf(campaign: Body): ThemeName | null {
	const text = unspaced(storyText(campaign));
	return (
		THEME_NAMES.find((name) => unspaced(THEMES[name].story) === text) ?? null
	);
}
