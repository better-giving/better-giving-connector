import {
	SkillsExtension,
	skillEntry,
} from "@modelcontextprotocol/server/ext/skills";

const NAME = "better-giving";
const URI = `skill://${NAME}/SKILL.md`;

type Offer = { text: string; needs: readonly string[] };

const FORMS_AND_PAGE = ["list_forms", "get_donation_page"];
// What the welcome offers next, each where the connection has its tools.
const OFFERS: readonly Offer[] = [
	{ text: "Start a campaign", needs: ["create_campaign"] },
	{ text: "See how a campaign is doing", needs: ["get_campaign"] },
	{
		text: "Look up a donor or a gift",
		needs: ["list_donors", "list_donations"],
	},
	{
		text: "Manage donation forms or see the donation page",
		needs: [...FORMS_AND_PAGE, "update_form"],
	},
];
const VIEW_FORMS: Offer = {
	text: "Look at donation forms or the donation page",
	needs: FORMS_AND_PAGE,
};

// The changes the skill names as waiting for a yes, by the tool that makes each.
const WAITS: Record<string, string> = {
	publish_campaign: "publishing a campaign",
	end_campaign: "ending one",
	update_form: "changing a live donation form",
	create_photo_upload_link: "adding a photo to a live campaign",
};

function offersFor(has: (tool: string) => boolean): string[] {
	const offers = has("update_form") ? OFFERS : [...OFFERS, VIEW_FORMS];
	return offers
		.filter((offer) => offer.needs.every(has))
		.map((offer) => offer.text);
}

function skillText(has: (tool: string) => boolean, offers: string[]): string {
	const steps = [
		has("list_nonprofits")
			? "Call list_nonprofits. Say in one line which nonprofit is connected: the one with `current` true. If they are an admin of others too, add that this connection works on that one only."
			: "Call get_profile. Say in one line which nonprofit is connected.",
		`Ask what they want to do next, and list these offers:\n${offers.map((offer) => `   - ${offer}`).join("\n")}`,
	];
	const named = Object.keys(WAITS)
		.filter(has)
		.map((tool) => WAITS[tool] as string);
	const waits =
		named.length > 0
			? [...named, "making any other change donors see at once"]
			: [];
	const yes =
		waits.length > 0
			? `
## Changes donors see

Before ${new Intl.ListFormat("en", { type: "disjunction" }).format(waits)}, say what will change and wait for an explicit yes in this chat. Neither a pick from the offers nor the request they opened with is that yes.
`
			: "";
	return `---
name: ${NAME}
description: Opens Better Giving for a nonprofit and offers what to do next. Use when someone types /better-giving, or asks to open Better Giving or what it can do here. A specific request about a campaign, donor, gift or result goes straight to the Better Giving tools.
---

# Better Giving

If they already asked for something specific, as in \`/better-giving how is my campaign doing\`, skip the welcome and do that. Asking to open Better Giving, or what it can do, gets the welcome.

Otherwise, welcome them:

${steps.map((step, i) => `${i + 1}. ${step}`).join("\n")}

The welcome is only that: don't look up, show or comment on the nonprofit's campaigns, donors, gifts or forms.

Then wait for their answer, and open only what they pick or ask for.
${yes}`;
}

/**
 * The skill Claude lists under `/` and opens when someone asks what they can
 * do; null where the connection has nothing to offer. `tools` is every tool the
 * connection has, never narrowed by what one request says about its client:
 * Claude lists and reads the skill in separate requests, and refuses it when
 * the two texts differ.
 */
export function welcomeSkill(
	tools: ReadonlySet<string>,
): SkillsExtension | null {
	const has = (tool: string) => tools.has(tool);
	const offers = offersFor(has);
	if (offers.length === 0) return null;
	const text = skillText(has, offers);
	const entry = () => skillEntry(NAME, { "SKILL.md": text });
	return new SkillsExtension({
		source: {
			list: async () => ({ skills: [await entry()] }),
			get: async (uri) => (uri === URI ? entry() : undefined),
			read: async (uri) =>
				uri === URI ? { text, mimeType: "text/markdown" } : undefined,
		},
	});
}
