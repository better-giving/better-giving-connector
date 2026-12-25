import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { PROMPTS } from "../src/mcp/prompts";

const SKILL = readFileSync("plugin/skills/better-giving/SKILL.md", "utf8");

/** The body under a `## ` heading, up to the next one. */
const section = (heading: string) =>
	SKILL.split(/^## /m).find((part) => part.startsWith(`${heading}\n`)) ?? "";

// Every line of a block holding a list item or an indent; prose blocks are free.
const menu = section("Menu")
	.split(/\n{2,}/)
	.filter((block) => /^(\s|(\d+[.)]|[-*+]) )/m.test(block))
	.flatMap((block) => block.split("\n"));

const requests = section("Requests")
	.split(/^### /m)
	.slice(1)
	.map((part) => {
		// A section of any other shape yields no text and no tools.
		const [, tools = "", text] =
			/^.*\n\nTools: (`\w+`(?:, `\w+`)*)\n\n> (.+)\n*$/.exec(part) ?? [];
		return {
			title: part.split("\n", 1)[0],
			text,
			needs: [...tools.matchAll(/\w+/g)].map(([tool]) => tool),
		};
	});

// The Claude plugin's skill carries its own copy of the connector's menu.

test("the skill's menu lists the connector's prompts as written", () => {
	expect(menu).toEqual(
		PROMPTS.map(
			({ title, description }, at) => `${at + 1}. ${title}: ${description}`,
		),
	);
});

// Compares every remaining field, so one added to PROMPTS fails here until the
// skill covers it.
test("each menu action carries its prompt's request and tools", () => {
	expect(requests).toEqual(
		PROMPTS.map(({ name: _, description: __, ...request }) => request),
	);
});

// Pins the address installed copies sign in to; a merge to main publishes it.
test("the listed plugin connects to the production server", () => {
	const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
	const [entry] = json(".claude-plugin/marketplace.json").plugins;

	expect(json(`${entry.source}/.mcp.json`).mcpServers).toEqual({
		"better-giving": {
			type: "http",
			url: "https://app.connect.better.giving/mcp",
		},
	});
});
