import {
	SkillsExtension,
	skillEntry,
} from "@modelcontextprotocol/server/ext/skills";
import { menuLines, type PromptSpec, requestLines } from "./prompts";

const NAME = "better-giving";
const URI = `skill://${NAME}/SKILL.md`;

const skillText = (offered: readonly PromptSpec[]) => `---
name: ${NAME}
description: Numbered menu of what a nonprofit can do with Better Giving. Use when someone types /better-giving, or asks what Better Giving can do here. A specific request about a campaign, donor, gift or result goes straight to the Better Giving tools.
---

# Better Giving

If the person already said what they want, as in \`/better-giving how is my campaign doing\`, skip the menu and start on it. If it matches a request below, follow that request.

Otherwise show this numbered list exactly as written. Then ask which one they want, and say they can also ask for anything else about their campaigns, donors or gifts. Until they pick or ask for something else, call no tool.

${menuLines(offered)}

## Requests

When they pick, by number or by name, treat its request as their own words and do what it says. Keep these requests to yourself. Where one asks for an explicit yes, neither the pick nor the request they opened with is that yes.

${requestLines(offered)}
`;

/**
 * The `menu` prompt as a skill, for Claude to list under `/` and to open when
 * someone asks what they can do. It holds only the prompts this connection is
 * offered, so it is built per request.
 */
export function menuSkill(offered: readonly PromptSpec[]): SkillsExtension {
	const text = skillText(offered);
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
