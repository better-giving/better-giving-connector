import { z } from "zod";
import {
	RENDER_TOOLS,
	WELCOME_CHOICES,
	type WelcomeChoice,
	WelcomeData,
} from "../widgets/model";
import { READ } from "./actions";
import { bodyOf } from "./read-pages";
import type { LocalSpec } from "./spec";
import { renderMeta } from "./widget-tools";

const FORMS_AND_PAGE = ["list_forms", "get_donation_page"];
// The tools a connection must have for the welcome to offer each choice.
const NEEDS: Record<WelcomeChoice, readonly string[]> = {
	start: ["create_campaign"],
	results: ["get_campaign"],
	find: ["list_donors", "list_donations"],
	"manage-forms": [...FORMS_AND_PAGE, "update_form"],
	"view-forms": FORMS_AND_PAGE,
};

/** What the welcome offers next, in order, on a connection with these tools: the card's buttons and the skill's list alike. */
export function welcomeChoices(tools: ReadonlySet<string>): WelcomeChoice[] {
	const offered = (Object.keys(WELCOME_CHOICES) as WelcomeChoice[]).filter(
		(choice) => NEEDS[choice].every((tool) => tools.has(tool)),
	);
	return offered.includes("manage-forms")
		? offered.filter((choice) => choice !== "view-forms")
		: offered;
}

const memberships = z.object({
	data: z.array(z.object({ name: z.string(), current: z.boolean() })),
});

/** The tool on a connection with these tools: its card offers only what they can do. */
export const showWelcome = (tools: ReadonlySet<string>): LocalSpec => ({
	tool: RENDER_TOOLS.welcome.tool,
	title: "Welcome",
	description:
		"Shows the operator the welcome card: which nonprofit is connected and buttons for what they can do next. Use it when they open Better Giving, ask what they can do here, or ask to use the better-giving skill, and name no task; a specific request goes straight to its own tool. The card is the whole welcome: add nothing after it, and open nothing else until they pick. Show it once in a chat, and again only if they ask for it.",
	input: z.strictObject({}),
	output: {
		schema: WelcomeData,
		summary: () =>
			"The welcome card is showing. Add nothing to it, and wait for the operator's pick.",
	},
	annotations: READ,
	_meta: renderMeta("welcome", "Opening Better Giving…", "Welcome ready"),
	needs: [],
	async run({ connection, client }) {
		const nonprofits = tools.has("list_nonprofits")
			? memberships.parse(
					bodyOf((await client.call(connection, "memberships.list", {})).body),
				).data
			: [];
		const structured: WelcomeData = {
			// the connection keeps the name it was made with; the list has today's
			nonprofit:
				nonprofits.find((nonprofit) => nonprofit.current)?.name ??
				connection.orgName,
			others: nonprofits.some((nonprofit) => !nonprofit.current),
			choices: welcomeChoices(tools),
		};
		return { text: JSON.stringify(structured), structured };
	},
});
