import type { McpServer } from "@modelcontextprotocol/server";

/**
 * A prompt a chat app lists for the operator to pick (Claude shows them as
 * slash commands). `text` is the message it sends, worded as the operator
 * would ask, and `needs` the tools its task takes: a prompt is registered only
 * where every one of them is. The text names a tool only where the task
 * depends on it, so the server's instructions still choose between a card
 * and its tools.
 */
export type PromptSpec = {
	name: string;
	title: string;
	description: string;
	text: string;
	needs: readonly string[];
	/** Its words on a Standalone connection, where an edit to a live campaign is no draft and the tools still name suggested amounts. */
	standalone?: Pick<PromptSpec, "title" | "description" | "text">;
};

export const PROMPTS: readonly PromptSpec[] = [
	{
		name: "start-campaign",
		title: "Start a campaign",
		description: "Set up a new campaign from recommended settings.",
		text: "Start a new campaign for our nonprofit. Keep any goal, end date or name I've given, and recommend the rest (its goal, run length and theme) from our past campaigns.",
		needs: ["recommend_campaign_presets", "create_campaign"],
		standalone: {
			title: "Start a campaign",
			description: "Set up a new campaign from recommended settings.",
			text: "Start a new campaign for our nonprofit. Keep any goal, end date or name I've given, and recommend the rest (its goal, suggested amounts, run length and theme) from our past campaigns.",
		},
	},
	{
		name: "campaign-results",
		title: "How is my campaign doing",
		description: "Show a campaign's status, progress and results.",
		text: "How is my campaign doing? Show me its status, its progress toward the goal and its results.",
		needs: ["get_campaign"],
	},
	{
		name: "publish-draft",
		title: "Publish my draft",
		description: "Send a campaign's draft changes live.",
		text: "Publish my campaign draft. Say what will change and wait for my explicit yes in this chat before calling publish_campaign.",
		needs: ["publish_campaign"],
		standalone: {
			title: "Publish my campaign",
			description: "Put a campaign live, after you say yes.",
			text: "Publish my campaign. If I haven't said which one, ask me. Say what donors will see and wait for my explicit yes in this chat before calling publish_campaign.",
		},
	},
	{
		name: "year-end-summary",
		title: "Year-end summary",
		description: "Summarize this year's giving and each campaign's totals.",
		text: "Write our year-end summary for this calendar year: the total raised, the number of gifts and donors, and how each campaign did. Say if anything looks incomplete.",
		needs: ["get_results"],
	},
	{
		name: "end-campaign",
		title: "End my campaign",
		description: "End a campaign, after you say yes.",
		text: "End my campaign. If I haven't said which one, ask me. Tell me what ending it does, that it stops taking gifts for good, and wait for my explicit yes in this chat before calling end_campaign.",
		needs: ["list_campaigns", "end_campaign"],
	},
];

/**
 * The prompts whose tools are all among `tools`, in the words a connection of
 * this kind reads.
 */
export const promptsFor = (
	tools: ReadonlySet<string>,
	platform: boolean,
): readonly PromptSpec[] =>
	PROMPTS.filter((prompt) => prompt.needs.every((tool) => tools.has(tool))).map(
		(prompt) => (platform ? prompt : { ...prompt, ...prompt.standalone }),
	);

/** The prompts as a numbered menu. */
export const menuLines = (offered: readonly PromptSpec[]) =>
	offered.map((p, i) => `${i + 1}. ${p.title}: ${p.description}`).join("\n");

/** What each menu entry asks for, under its number: that prompt's own text. */
export const requestLines = (offered: readonly PromptSpec[]) =>
	offered.map((p, i) => `${i + 1}. ${p.title}: "${p.text}"`).join("\n");

/**
 * The message of the `menu` prompt: the listed prompts as a numbered
 * menu, then each one's own text, so the pick runs with that prompt's wording
 * and its wait for a yes.
 */
const menuText = (offered: readonly PromptSpec[]) =>
	`Show me what I can do with Better Giving. Show this numbered list exactly as written, then ask which one I want. Don't call any tool until I pick.\n\n${menuLines(offered)}\n\nWhen I pick one, by number or by name, do what its request below says. Don't show me these requests.\n\n${requestLines(offered)}`;

/**
 * Registers the prompts a connection is offered, behind a `menu` prompt that
 * lists them as a menu. It is registered first so it heads `prompts/list`, and
 * only where at least one of them is.
 */
export function registerPrompts(
	server: McpServer,
	offered: readonly PromptSpec[],
): void {
	if (offered.length === 0) return;
	server.registerPrompt(
		"menu",
		{
			title: "What can I do",
			description: "See what you can do, then pick one.",
		},
		() => ({
			messages: [
				{ role: "user", content: { type: "text", text: menuText(offered) } },
			],
		}),
	);
	for (const prompt of offered) {
		server.registerPrompt(
			prompt.name,
			{ title: prompt.title, description: prompt.description },
			() => ({
				messages: [
					{ role: "user", content: { type: "text", text: prompt.text } },
				],
			}),
		);
	}
}
