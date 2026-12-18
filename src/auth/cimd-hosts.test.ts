import { expect, test } from "vitest";
import { isCimdClientIdAllowed } from "./cimd-hosts";

const PATH = "/oauth/mcp-oauth-client-metadata";

test.each([
	`https://claude.ai${PATH}`,
	`https://claude.com${PATH}`,
	`https://anthropic.com${PATH}`,
])("a client_id at %s is allowed", (clientId) => {
	expect(isCimdClientIdAllowed(clientId)).toBe(true);
});

test.each([
	[
		"a host that only starts with an allowed one",
		`https://claude.ai.evil.example${PATH}`,
	],
	["a host that only ends with an allowed one", `https://evilclaude.ai${PATH}`],
	["a hyphenated lookalike", `https://claude.ai-evil.example${PATH}`],
	["a subdomain of an allowed host", `https://www.claude.ai${PATH}`],
	["userinfo naming an allowed host", `https://claude.ai@evil.example${PATH}`],
	["an allowed host only in the path", "https://evil.example/claude.ai"],
	["plain http on an allowed host", `http://claude.ai${PATH}`],
	["a string that is not a URL", "not a url"],
])("a client_id with %s is refused", (_name, clientId) => {
	expect(isCimdClientIdAllowed(clientId)).toBe(false);
});
