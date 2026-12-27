/** @jsxImportSource hono/jsx/dom */
// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { WELCOME } from "../../../test/widget-host/fixtures";
import { WelcomeData } from "../model";
import { applyStyles, flush, startHost } from "../test-dom";
import { renderWidget } from "../ui/widget";
import { WelcomeCard } from "./welcome";

async function show(data: Partial<WelcomeData> = {}) {
	const { bridge, host } = await startHost();
	const sent: string[] = [];
	const called: string[] = [];
	const answer = { isError: false, silent: false };
	bridge.onmessage = async ({ content }) => {
		for (const block of content)
			if (block.type === "text") sent.push(block.text);
		if (answer.silent) return new Promise(() => {});
		return { isError: answer.isError };
	};
	bridge.oncalltool = async ({ name }) => {
		called.push(name);
		return { content: [] };
	};
	const root = document.createElement("div");
	document.body.replaceChildren(root);
	renderWidget(root, host, WelcomeData, WelcomeCard, "Opening…");
	await bridge.sendToolResult({
		content: [],
		structuredContent: { ...WELCOME, ...data },
	});
	await vi.waitFor(() => expect(root.querySelector("h2")).not.toBeNull());
	const button = (label: string) => {
		const found = [...root.querySelectorAll("button")].find(
			(b) => b.textContent === label,
		);
		if (!found) throw new Error(`no button named ${label}`);
		return found;
	};
	return { root, sent, called, answer, button };
}

const labels = (root: HTMLElement) =>
	[...root.querySelectorAll("button")].map((b) => b.textContent);

describe("welcome card", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		document.head.replaceChildren();
	});

	it("shows the nonprofit's name and the choices, and nothing else", async () => {
		const { root } = await show();
		expect(root.textContent).toBe(
			"Tindle Creek Food PantryStart a campaignCheck campaign resultsFind a donor or giftManage donation forms and page",
		);
	});

	it("offers only the choices it was given", async () => {
		const { root } = await show({ choices: ["results", "view-forms"] });
		expect(labels(root)).toEqual([
			"Check campaign results",
			"Look at donation forms and page",
		]);
	});

	it("says the person's other nonprofits aren't connected, when they have others", async () => {
		const { root } = await show({ others: true });
		expect(root.textContent).toContain(
			"Your other nonprofits aren’t connected here.",
		);
	});

	it("stands in for a missing name", async () => {
		const { root } = await show({ nonprofit: " " });
		expect(root.querySelector("h2")?.textContent).toBe("Your nonprofit");
	});

	it("sends the choice to the chat as the person's message, and calls no tool", async () => {
		const { button, sent, called } = await show();
		button("Start a campaign").click();
		await vi.waitFor(() =>
			expect(sent).toEqual(["Help me start a new campaign on Better Giving."]),
		);
		expect(called).toEqual([]);
	});

	it("keeps every button usable while the chat hasn't answered", async () => {
		const now = vi.spyOn(performance, "now").mockReturnValue(1000);
		const { answer, button, sent } = await show();
		answer.silent = true;
		button("Start a campaign").click();
		await vi.waitFor(() => expect(sent).toHaveLength(1));
		button("Find a donor or gift").click();
		await vi.waitFor(() => expect(sent).toHaveLength(2));
		now.mockReturnValue(1600);
		button("Start a campaign").click();
		await vi.waitFor(() => expect(sent).toHaveLength(3));
	});

	it("lets a long label wrap, against the registry's nowrap ds-btn", async () => {
		applyStyles("ui/styles.css", "welcome/welcome.css");
		const { button } = await show();
		expect(
			getComputedStyle(button("Manage donation forms and page")).whiteSpace,
		).toBe("normal");
	});

	it("sends one message for a double press, and another once that has passed", async () => {
		const now = vi.spyOn(performance, "now").mockReturnValue(1000);
		const { button, sent } = await show();
		button("Start a campaign").click();
		now.mockReturnValue(1400);
		button("Start a campaign").click();
		await flush(20);
		expect(sent).toHaveLength(1);

		now.mockReturnValue(1600);
		button("Start a campaign").click();
		await vi.waitFor(() => expect(sent).toHaveLength(2));
	});

	it("says what to do under the button the chat refused, until the next press", async () => {
		const { root, answer, button } = await show();
		answer.isError = true;
		button("Find a donor or gift").click();
		await vi.waitFor(() =>
			expect(root.querySelector('[role="status"]')?.textContent).toBe(
				"Find a donor or gift: couldn’t ask the chat. Type it in the message box instead.",
			),
		);
		const note = root.querySelector(".welcome-refused");
		expect(note?.textContent).toBe(
			"Couldn’t ask the chat.Type it in the message box instead.",
		);
		expect(note?.parentElement?.contains(button("Find a donor or gift"))).toBe(
			true,
		);
		expect(root.querySelectorAll(".welcome-refused")).toHaveLength(1);
		expect(
			button("Find a donor or gift").getAttribute("aria-describedby"),
		).toBe(note?.id);

		answer.silent = true;
		button("Start a campaign").click();
		await vi.waitFor(() =>
			expect(root.querySelector(".welcome-refused")).toBeNull(),
		);
		expect(root.querySelector('[role="status"]')?.textContent).toBe("");
	});
});
