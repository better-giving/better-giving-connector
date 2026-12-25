/** @jsxImportSource hono/jsx/dom */
// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONTENT_EDITOR, EDITOR } from "../../../test/widget-host/fixtures";
import { CampaignEditorData } from "../model";
import { flush, startHost } from "../test-dom";
import { renderWidget } from "../ui/widget";
import { CampaignEditor } from "./editor";

type Args = Record<string, unknown>;
const UPLOAD = "https://give.bayanihan.org/upload/x";
const saved: Args[] = [];
const opened: string[] = [];
const asked: Args[] = [];
beforeEach(() => {
	asked.length = 0;
	saved.length = 0;
	opened.length = 0;
});

async function show(data: CampaignEditorData) {
	const { bridge, host } = await startHost({ context: {} });
	bridge.oncalltool = async ({ name, arguments: args = {} }) => {
		if (name === "app_save_campaign_edit") saved.push(args);
		if (name === "app_photo_upload_link") {
			asked.push(args);
			return {
				content: [{ type: "text", text: "ok" }],
				structuredContent: { url: UPLOAD, expiresAt: "2030-01-01T00:00:00Z" },
			};
		}
		return {
			content: [{ type: "text", text: "ok" }],
			structuredContent: data,
		};
	};
	bridge.onopenlink = async ({ url }) => {
		opened.push(url);
		return {};
	};
	const root = document.createElement("div");
	document.body.replaceChildren(root);
	renderWidget(root, host, CampaignEditorData, CampaignEditor, "Loading…");
	await bridge.sendToolResult({ content: [], structuredContent: data });
	await vi.waitFor(() => expect(root.querySelector(".editor")).not.toBeNull());
	return root;
}

const button = (root: HTMLElement, label: string) =>
	[...root.querySelectorAll("button")].find((b) => b.textContent === label);
const field = (root: HTMLElement, label: string) => {
	const found = [...root.querySelectorAll("label")].find(
		(l) => l.textContent === label,
	);
	const el = found && document.getElementById(found.htmlFor);
	if (!el) throw new Error(`no field labelled ${label}`);
	return el as HTMLInputElement | HTMLTextAreaElement;
};
const type = async (root: HTMLElement, label: string, value: string) => {
	const el = field(root, label);
	el.value = value;
	el.dispatchEvent(new Event("input", { bubbles: true }));
	await flush();
};
const savedPage = async (root: HTMLElement) => {
	await vi.waitFor(() => expect(button(root, "Save")?.disabled).toBe(false));
	button(root, "Save")?.click();
	await vi.waitFor(() => expect(saved).toHaveLength(1));
	return saved[0]?.page;
};

const blocks = EDITOR.page.pageKind === "blocks" ? EDITOR.page.blocks : [];
const content =
	CONTENT_EDITOR.page.pageKind === "content" ? CONTENT_EDITOR.page.content : {};

describe("better.giving's page in the editor", () => {
	it("is saved in the order it was read, a part the editor doesn't know untouched", async () => {
		const unknown = { type: "impact", rows: [1, 2] };
		const root = await show({
			...EDITOR,
			page: { pageKind: "blocks", blocks: [...blocks, unknown] },
		});

		await type(root, "Title", "Storm relief");
		await type(root, "Story", "One.\n\nTwo.");
		await type(root, "Goal (USD)", "$15,000");

		expect(await savedPage(root)).toEqual({
			pageKind: "blocks",
			blocks: [
				{ type: "title", text: "Storm relief" },
				{ type: "story", text: "One.\n\nTwo." },
				blocks[2],
				{ type: "goal-bar", goal: { amount: "15000", currency: "USD" } },
				unknown,
			],
		});
	});

	it("holds Save and Publish while the goal is no amount, and takes an empty one as no goal", async () => {
		const root = await show(EDITOR);

		await type(root, "Goal (USD)", "lots");
		await vi.waitFor(() => expect(button(root, "Save")?.disabled).toBe(true));
		expect(button(root, "Publish")?.disabled).toBe(true);
		expect(field(root, "Goal (USD)").getAttribute("aria-invalid")).toBe("true");

		await type(root, "Goal (USD)", "");
		const page = (await savedPage(root)) as { blocks: unknown[] };
		expect(page.blocks[3]).toEqual({ type: "goal-bar", goal: null });
	});

	it("groups thousands by comma, and never reads a decimal comma as one", async () => {
		const root = await show(EDITOR);

		await type(root, "Goal (USD)", "5000,50");

		expect(button(root, "Save")?.disabled).toBe(true);
		await type(root, "Goal (USD)", "1,234,567.50");
		const page = (await savedPage(root)) as { blocks: unknown[] };
		expect(page.blocks[3]).toEqual({
			type: "goal-bar",
			goal: { amount: "1234567.50", currency: "USD" },
		});
	});

	it.each(["  ", "a".repeat(201)])(
		"holds Save on a title the site refuses, and says why",
		async (title) => {
			const root = await show(EDITOR);

			await type(root, "Title", title);

			expect(button(root, "Save")?.disabled).toBe(true);
			const box = field(root, "Title");
			expect(
				document.getElementById(box.getAttribute("aria-describedby") ?? "")
					?.textContent,
			).toBe("Enter a title between 1 and 200 characters.");
		},
	);
});

describe("the editor's cover photo", () => {
	it("is shown, and replaced through a one-time upload page", async () => {
		const root = await show(EDITOR);
		expect(root.querySelector('img[alt="The cover now"]')).not.toBeNull();

		button(root, "Replace photo")?.click();

		await vi.waitFor(() => expect(opened).toEqual([UPLOAD]));
		expect(asked).toEqual([{ id: EDITOR.campaign.id }]);
	});

	it("draws no empty frame where the site gives no address for it", async () => {
		const root = await show({ ...CONTENT_EDITOR, images: {} });

		expect(button(root, "Replace photo")).toBeDefined();
		expect(root.querySelector(".ds-image-placeholder")).toBeNull();
	});
});

describe("a Standalone page in the editor", () => {
	const doc = (...texts: string[]) => ({
		type: "doc",
		content: texts.map((text) => ({
			type: "paragraph",
			content: [{ type: "text", text }],
		})),
	});

	it("saves the words of every field", async () => {
		const root = await show(CONTENT_EDITOR);

		await type(root, "Heading", "New heading");
		await type(root, "Intro", "New intro");
		await type(root, "Story", "One.\n\nTwo.");
		await type(root, "Photo description (alt text)", "A truck");
		await type(root, "What amount 2 buys", "Water for a week");
		await type(root, "Question 1", "Where do gifts go?");
		await type(root, "Answer 1", "To food.");

		expect(await savedPage(root)).toEqual({
			pageKind: "content",
			content: {
				heading: "New heading",
				lede: "New intro",
				story: doc("One.", "Two."),
				hero: { ...content.hero, alt: "A truck" },
				tiers: [
					content.tiers?.[0],
					{ amountMinor: 5000, buys: "Water for a week" },
				],
				faq: [{ question: "Where do gifts go?", answer: doc("To food.") }],
			},
		});
	});

	it("saves only what was edited, so a photo uploaded meanwhile stays", async () => {
		const root = await show(CONTENT_EDITOR);

		await type(root, "Heading", "New heading");

		expect(await savedPage(root)).toEqual({
			pageKind: "content",
			content: { heading: "New heading" },
		});
	});

	it("never rewrites the story box under someone typing in the middle of it", async () => {
		const root = await show({
			...CONTENT_EDITOR,
			page: { pageKind: "content", content: { story: doc("One.", "Two.") } },
		});
		const box = field(root, "Story");
		const written = vi.spyOn(box, "value", "set");

		await type(root, "Story", "One. \n\nTwo.");
		await type(root, "Story", "One. M\n\nTwo.");

		// writing any other text, even for a moment, moves the caret to the end
		expect(new Set(written.mock.calls.flat())).toEqual(
			new Set(["One. \n\nTwo.", "One. M\n\nTwo."]),
		);
	});

	it("keeps the same amount box while a number is typed into it", async () => {
		const root = await show(CONTENT_EDITOR);
		const box = field(root, "Amount 1 (USD)");

		await type(root, "Amount 1 (USD)", "3");
		await type(root, "Amount 1 (USD)", "30");

		expect(field(root, "Amount 1 (USD)")).toBe(box);
	});

	it("keeps the blank line someone types to start a paragraph", async () => {
		const root = await show(CONTENT_EDITOR);

		await type(root, "Story", "One.\n\n");

		expect(field(root, "Story").value).toBe("One.\n\n");
	});

	it("warns that an edit loses a story's formatting, only while it has some", async () => {
		const bold = { type: "text", text: "Bold", marks: [{ type: "bold" }] };
		const story = {
			type: "doc",
			content: [{ type: "paragraph", content: [bold] }],
		};
		const root = await show({
			...CONTENT_EDITOR,
			page: { pageKind: "content", content: { story } },
		});
		const help = () =>
			document.getElementById(
				field(root, "Story").getAttribute("aria-describedby") ?? "",
			)?.textContent;

		expect(help()).toContain("An edit here removes");
		await type(root, "Story", "Plain");
		await vi.waitFor(() => expect(help()).not.toContain("removes"));
	});
});

describe("the editor's View page", () => {
	it("opens a live campaign's own page, and isn't there for a draft or an ended one", async () => {
		const live = await show(CONTENT_EDITOR);
		button(live, "View page")?.click();
		await vi.waitFor(() =>
			expect(opened).toEqual([CONTENT_EDITOR.campaign.url]),
		);

		expect(button(await show(EDITOR), "View page")).toBeUndefined();
		const ended = { ...CONTENT_EDITOR.campaign, status: "ended" as const };
		expect(
			button(await show({ ...CONTENT_EDITOR, campaign: ended }), "View page"),
		).toBeUndefined();
	});
});
