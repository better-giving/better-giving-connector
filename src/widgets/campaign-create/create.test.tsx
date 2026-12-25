/** @jsxImportSource hono/jsx/dom */
// @vitest-environment happy-dom
import type { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	CREATE,
	CREATED,
	CREATED_OPEN_END_DATE,
} from "../../../test/widget-host/fixtures";
import { THEMES } from "../../presets/themes";
import { CampaignCreateData, type CreateResult } from "../model";
import {
	applyStyles,
	cardRules,
	nestedCards,
	sheetText,
	startHost,
} from "../test-dom";
import { renderWidget } from "../ui/widget";
import { CampaignCreate } from "./create";

const RESULT: CreateResult = {
	campaign: { id: "c9", title: "Year-end appeal", status: "draft" },
	steps: [
		{ step: "create", status: "done" },
		{ step: "settings", status: "done" },
		{ step: "form", status: "skipped" },
		{ step: "page", status: "done" },
	],
	failedStep: null,
};

const answer = (result: CreateResult) => ({
	content: [{ type: "text" as const, text: "ok" }],
	structuredContent: result,
});

/** The chat app under the card mounted last. */
let bridge: AppBridge;

async function mountForm(
	result: CreateResult,
	reply: () => Promise<ReturnType<typeof answer>> = async () => answer(result),
	data: CampaignCreateData = CREATE,
) {
	const started = await startHost({ context: {} });
	const { host } = started;
	bridge = started.bridge;
	bridge.oncalltool = reply satisfies AppBridge["oncalltool"];
	document.body.replaceChildren();
	const root = document.createElement("div");
	document.body.append(root);
	renderWidget(root, host, CampaignCreateData, CampaignCreate, "Loading…");
	await bridge.sendToolResult({ content: [], structuredContent: data });
	await vi.waitFor(() =>
		expect(root.querySelector(".ds-radio-cards")).not.toBeNull(),
	);
	return root;
}

async function createWith(result: CreateResult, data?: CampaignCreateData) {
	const root = await mountForm(result, undefined, data);
	const create = [...root.querySelectorAll("button")].find(
		(b) => b.textContent === "Create draft",
	);
	create?.click();
	await vi.waitFor(() => expect(root.querySelector(".created")).not.toBeNull());
	return root;
}

describe("the create card's header", () => {
	it("holds the Draft badge in the card's status slot", async () => {
		const root = await mountForm(RESULT);
		const badge = root.querySelector(".ds-card-status > .ds-badge-warning");
		expect(badge?.textContent).toBe("Draft");
		expect(badge?.classList.contains("ds-badge")).toBe(true);
	});
});

describe("the create card's groups", () => {
	it("draws no card inside the widget's card; the recommendations are a group of it", async () => {
		const root = await mountForm(RESULT);
		expect(root.querySelectorAll("article.ds-card")).toHaveLength(1);
		expect(nestedCards(root)).toEqual([]);
		expect(root.querySelector(".ds-card .recs")).not.toBeNull();
		expect(cardRules("campaign-create/create.css", "recs")).toEqual([]);
	});

	it("draws no card inside the created card", async () => {
		const root = await createWith(RESULT);
		expect(root.querySelectorAll("article.ds-card")).toHaveLength(1);
		expect(nestedCards(root)).toEqual([]);
	});
});

describe("the create card's presets", () => {
	it("are the registry's radio cards, one per preset in order, the selected one checked", async () => {
		const root = await mountForm(RESULT);
		const group = root.querySelector("fieldset.presets");
		expect(group?.querySelector("legend")?.textContent).toBe("Campaign preset");
		const cards = [
			...(group?.querySelectorAll(".ds-radio-cards > .ds-radio-card") ?? []),
		];
		expect(cards).toHaveLength(CREATE.presets.length);
		for (const card of cards) {
			expect(card.querySelector(".ds-radio-card-cover > svg")).not.toBeNull();
			expect(card.querySelector(".ds-radio-card-badge > svg")).not.toBeNull();
		}
		for (const [i, preset] of CREATE.presets.entries()) {
			const list = cards[i]?.querySelector(
				".ds-radio-card-body > .ds-radio-card-desc .ds-amount-chips",
			);
			expect(
				[...(list?.querySelectorAll(":scope > .ds-amount-chip") ?? [])].map(
					(chip) => chip.textContent,
				),
			).toEqual(
				preset.suggestedAmounts.map((a) =>
					new Intl.NumberFormat("en-US", {
						style: "currency",
						currency: a.currency,
						maximumFractionDigits: 0,
					}).format(Number(a.amount)),
				),
			);
			const labelId = list?.getAttribute("aria-labelledby") ?? "";
			expect(root.ownerDocument.getElementById(labelId)?.textContent).toBe(
				"Gift amounts",
			);
		}
		expect(
			cards.map((c) => c.querySelector(".ds-radio-card-title")?.textContent),
		).toEqual(CREATE.presets.map((p) => `${THEMES[p.theme].label} ${p.title}`));
		const radios = cards.map((c) => c.querySelector("input"));
		expect(radios.map((r) => r?.checked)).toEqual(
			CREATE.presets.map((p) => p.theme === CREATE.selected),
		);
		expect(root.querySelector(".preset, .preset-checked, .radio")).toBeNull();
		expect(cardRules("campaign-create/create.css", "presets")).toEqual([]);
	});

	it("checks another preset and names it in the footer's summary", async () => {
		const root = await mountForm(RESULT);
		const capital = CREATE.presets.find((p) => p.theme === "capital");
		const radio = root.querySelector<HTMLInputElement>(
			'.ds-radio-card input[value="capital"]',
		);
		radio?.click();
		await vi.waitFor(() =>
			expect(root.querySelector(".summary")?.textContent).toContain(
				capital?.title,
			),
		);
		expect(radio?.checked).toBe(true);
	});

	it("holds the choice while a create request is in flight", async () => {
		let release = () => {};
		const root = await mountForm(
			RESULT,
			() =>
				new Promise((resolve) => {
					release = () => resolve(answer(RESULT));
				}),
		);
		const summary = root.querySelector(".summary")?.textContent;
		const radios = [
			...root.querySelectorAll<HTMLInputElement>(".ds-radio-card input"),
		];
		const before = radios.map((r) => r.checked);
		[...root.querySelectorAll("button")]
			.find((b) => b.textContent === "Create draft")
			?.click();
		await vi.waitFor(() => expect(radios.every((r) => r.disabled)).toBe(true));

		const other = radios.find((r) => !r.checked);
		other?.click();
		radios
			.find((r) => r.checked)
			?.dispatchEvent(
				new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
			);
		await new Promise((r) => setTimeout(r, 0));
		expect(radios.map((r) => r.checked)).toEqual(before);
		expect(root.querySelector(".summary")?.textContent).toBe(summary);

		release();
		await vi.waitFor(() =>
			expect(root.querySelector(".created")).not.toBeNull(),
		);
	});

	it("draws each theme's art at the registry cover's ratio, so the cover crops nothing", async () => {
		const root = await mountForm(RESULT);
		const cover =
			/\.ds-radio-card-cover\s*\{[^}]*aspect-ratio:\s*(\d+)\s*\/\s*(\d+)/.exec(
				sheetText("registry/styles/radio-card-css.css"),
			);
		expect(cover).not.toBeNull();
		const ratio = Number(cover?.[1]) / Number(cover?.[2]);
		const boxes = [...root.querySelectorAll(".ds-radio-card-cover > svg")].map(
			(svg) => svg.getAttribute("viewBox")?.split(" ").map(Number) ?? [],
		);
		expect(boxes).toHaveLength(CREATE.presets.length);
		for (const [, , w = 0, h = 1] of boxes) expect(w / h).toBeCloseTo(ratio);
	});
});

describe("where the card shows gift amounts", () => {
	it("recommends them beside the goal, length and theme", async () => {
		const root = await mountForm(RESULT);

		expect(
			[...root.querySelectorAll(".rec > dt")].map((t) => t.textContent),
		).toEqual(["Goal", "Gift amounts", "Length", "Theme"]);
	});
});

describe("where the card shows no gift amounts", () => {
	const data = { ...CREATE, noGiftAmounts: true };

	it("offers none, on the presets or among the recommendations", async () => {
		const root = await mountForm(RESULT, undefined, data);

		expect(root.querySelector(".ds-amount-chips")).toBeNull();
		expect(root.textContent).not.toContain("Gift amounts");
	});

	it("lists only what was done on the created draft, not the skipped form step", async () => {
		const root = await createWith(CREATED, data);

		const marks = [...root.querySelectorAll(".check")].map((c) => c.className);
		expect(marks).toEqual(Array(3).fill("check check-done"));
		expect(root.textContent).not.toContain(
			"Donors give on the campaign's own page",
		);
	});
});

describe("the create card's footer", () => {
	it("holds Customize, Create draft and the summary in a footer after the body", async () => {
		const root = await mountForm(RESULT);
		const footer = root.querySelector("article.card > .ds-card-footer");

		expect(
			footer?.previousElementSibling?.classList.contains("ds-card-body"),
		).toBe(true);
		expect(root.querySelector(".ds-card-body .ds-card-footer")).toBeNull();
		expect(
			[...(footer?.querySelectorAll("button") ?? [])].map((b) => b.textContent),
		).toEqual(["Customize", "Create draft"]);
		expect(footer?.querySelector(".summary")?.textContent).toContain(" by ");
	});

	describe("actions", () => {
		afterEach(() => document.head.replaceChildren());

		it("wrap their row, against the registry's nowrap ds-btn", async () => {
			applyStyles("ui/styles.css", "campaign-create/create.css");
			const root = await mountForm(RESULT);
			const actions = root.querySelector<HTMLElement>(
				".ds-card-footer .foot-actions",
			);
			expect(actions?.querySelectorAll(".ds-btn")).toHaveLength(2);
			expect(actions && getComputedStyle(actions).display).toBe("flex");
			expect(actions && getComputedStyle(actions).flexWrap).toBe("wrap");
		});

		it("do not wrap under the registry sheet alone, so the create rule is what wraps them", async () => {
			applyStyles("ui/styles.css");
			const root = await mountForm(RESULT);
			const actions = root.querySelector<HTMLElement>(
				".ds-card-footer .foot-actions",
			);
			expect(actions && getComputedStyle(actions).flexWrap).not.toBe("wrap");
		});
	});
});

describe("the create card's outcome", () => {
	it("says a draft was created", async () => {
		const root = await createWith(RESULT);

		expect(root.querySelector(".eyebrow")?.textContent).toBe("Draft created");
		expect(root.textContent).toContain("Campaign created");
		expect(root.textContent).not.toContain("already existed");
	});

	it("says a draft with that title already existed, and nothing on it changed", async () => {
		const root = await createWith({
			...RESULT,
			replayed: true,
			steps: [
				{ step: "create", status: "done" },
				{ step: "settings", status: "skipped", detail: "Left as it is." },
				{ step: "form", status: "skipped" },
				{ step: "page", status: "skipped" },
			],
		});

		expect(root.querySelector(".eyebrow")?.textContent).toBe(
			"Draft already existed",
		);
		expect(root.textContent).toContain(
			"A draft with this title already existed. Nothing on it was changed.",
		);
		expect(root.textContent).not.toContain("Draft created");
		expect(root.textContent).not.toContain("Campaign created");
	});

	it("ticks the goal but not the end date when the date needs a time zone, and its button asks the chat to set the date", async () => {
		const root = await createWith(CREATED_OPEN_END_DATE);

		expect(
			[...root.querySelectorAll(".check")].map((c) => c.textContent),
		).toEqual([
			"✓Done: Campaign created",
			"✓Done: Goal set",
			"✓Done: Campaign page filled in",
			"○Not done: End date Dec 15, 2026 needs a time zone",
		]);
		const button = [...root.querySelectorAll("button")].find(
			(b) => b.textContent === "Set end date",
		);
		bridge.onmessage = async () => ({ isError: true });
		button?.click();
		await vi.waitFor(() =>
			expect(root.querySelector("[role=alert]")?.textContent).toContain(
				"Couldn't ask the chat to set the end date.",
			),
		);
		const asked = vi.fn(async () => ({}));
		bridge.onmessage = asked;
		button?.click();
		await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce());
		expect(JSON.stringify(asked.mock.calls[0])).toContain(
			"to 2026-12-15. First ask me which time zone it ends in.",
		);
		await vi.waitFor(() =>
			expect(root.querySelector("[role=alert]")?.textContent).toBe(""),
		);
	});

	it("says what was filled in on an existing draft", async () => {
		const root = await createWith({
			...RESULT,
			replayed: true,
			steps: [
				{ step: "create", status: "done" },
				{ step: "settings", status: "done" },
				{ step: "form", status: "skipped" },
				{ step: "page", status: "skipped" },
			],
		});

		expect(root.textContent).toContain("already existed");
		expect(root.textContent).toContain("Only what is ticked above");
		expect(root.textContent).not.toContain("Nothing on it was changed");
	});
});
