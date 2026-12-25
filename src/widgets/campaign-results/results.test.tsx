/** @jsxImportSource hono/jsx/dom */
// @vitest-environment happy-dom
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps/app-bridge";
import { describe, expect, it, vi } from "vitest";
import {
	blobImage,
	FIXTURES,
	IMAGE_ORIGINS,
	RESULTS_LIVE,
	SHOT_CREATED,
} from "../../../test/widget-host/fixtures";
import { CampaignResultsData } from "../model";
import {
	applyStyles,
	cardRules,
	flush,
	mount,
	nestedCards,
	separatorRules,
	startHost,
} from "../test-dom";
import { renderWidget } from "../ui/widget";
import { CampaignResults } from "./results";
import { Facts } from "./stats";

async function show(data: CampaignResultsData, context: McpUiHostContext = {}) {
	const { bridge, host } = await startHost({ context });
	document.body.replaceChildren();
	const root = document.createElement("div");
	document.body.append(root);
	renderWidget(
		root,
		host,
		CampaignResultsData,
		CampaignResults,
		"Loading results…",
	);
	await bridge.sendToolResult({ content: [], structuredContent: data });
	await vi.waitFor(() =>
		expect(root.textContent).not.toContain("Loading results…"),
	);
	return { bridge, root };
}

const PICTURE = { url: null, theme: null, origins: IMAGE_ORIGINS };

const endedNote = (root: HTMLElement) =>
	[...root.querySelectorAll("p")].find((p) =>
		p.textContent?.includes("no longer takes gifts"),
	)?.textContent;

const button = (root: HTMLElement, text: string) => {
	const found = [...root.querySelectorAll("button")].find(
		(b) => b.textContent === text,
	);
	if (!found) throw new Error(`no button ${text}`);
	return found;
};

describe("campaign results money", () => {
	it.each([
		["en-US", "$3,240.50"],
		["en-PH", "$3,240.50"],
		["de-DE", "3.240,50"],
	])(
		"shows the raised amount in %s, still in dollars",
		async (locale, shown) => {
			const { root } = await show(RESULTS_LIVE, { locale });
			const text = root.querySelector(".raised")?.textContent ?? "";
			expect(text).toContain(shown);
			expect(text).toMatch(/\$/);
			expect(text).not.toMatch(/[₱€]/);
		},
	);
});

describe("campaign results", () => {
	it("says so when the host won't open the campaign page", async () => {
		const { bridge, root } = await show(RESULTS_LIVE);
		bridge.onopenlink = async () => ({ isError: true });
		button(root, "View page").click();
		await vi.waitFor(() =>
			expect(root.querySelector('[role="alert"]')?.textContent).toMatch(
				/couldn't open/i,
			),
		);
	});

	it("counts donors in the reader's locale in the end confirm", async () => {
		const { root } = await show(
			{ ...RESULTS_LIVE, donors: 1234 },
			{ locale: "de-DE" },
		);
		button(root, "End campaign").click();
		await vi.waitFor(() =>
			expect(root.querySelector(".confirm p")?.textContent).toContain(
				"1.234 donors have given",
			),
		);
	});

	it("counts one gift as a gift on an ended campaign", async () => {
		const ended = {
			...RESULTS_LIVE,
			campaign: { ...RESULTS_LIVE.campaign, status: "ended" as const },
		};
		const one = await show({ ...ended, giftCount: 1 });
		expect(endedNote(one.root)).toContain(" 1 gift, $3,240.50 in all.");
		const many = await show({ ...ended, giftCount: 1020 }, { locale: "de-DE" });
		expect(endedNote(many.root)).toContain(" 1.020 gifts, ");
	});

	it("puts focus back on End campaign when the confirm closes", async () => {
		const { root } = await show(RESULTS_LIVE);
		button(root, "End campaign").click();
		await vi.waitFor(() => expect(button(root, "Keep it live")).toBeTruthy());
		button(root, "Keep it live").click();
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(button(root, "End campaign")),
		);

		button(root, "End campaign").click();
		await vi.waitFor(() =>
			expect(root.querySelector(".confirm")).not.toBeNull(),
		);
		root
			.querySelector(".confirm")
			?.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
			);
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(button(root, "End campaign")),
		);
	});
});

describe("campaign results card footer", () => {
	const draft = {
		...RESULTS_LIVE,
		campaign: { ...RESULTS_LIVE.campaign, status: "draft" as const, url: null },
	};
	const ended = {
		...RESULTS_LIVE,
		campaign: { ...RESULTS_LIVE.campaign, status: "ended" as const },
	};
	const footerButtons = (root: HTMLElement) =>
		[...root.querySelectorAll(".ds-card-footer button")].map(
			(b) => b.textContent,
		);

	it.each([
		["draft", draft],
		["live", RESULTS_LIVE],
	])(
		"puts a %s campaign's footer under the body, not inside it",
		async (_state, data) => {
			const { root } = await show(data);
			const footer = root.querySelector("article.card > .ds-card-footer");

			expect(footer).not.toBeNull();
			expect(
				footer?.previousElementSibling?.classList.contains("ds-card-body"),
			).toBe(true);
			expect(root.querySelector(".ds-card-body .ds-card-footer")).toBeNull();
		},
	);

	it("holds a live campaign's actions in the footer", async () => {
		const { root } = await show(RESULTS_LIVE);

		expect(footerButtons(root)).toEqual([
			"End campaign",
			"Share link",
			"View page",
		]);
	});

	it("adds Publish changes to the footer only when a draft is pending", async () => {
		const pending = await show({ ...RESULTS_LIVE, pendingDraft: true });

		expect(footerButtons(pending.root)).toEqual([
			"Publish changes",
			"End campaign",
			"Share link",
			"View page",
		]);
	});

	it("holds a draft's Edit and Publish in the footer", async () => {
		const { root } = await show(draft);

		expect(footerButtons(root)).toEqual(["Edit", "Publish"]);
	});

	it("asks the chat to open a draft's editor on Edit, and says so when it can't", async () => {
		const { bridge, root } = await show(draft);
		const sent: unknown[] = [];
		bridge.onmessage = async ({ content }) => {
			sent.push(content);
			return {};
		};
		button(root, "Edit").click();
		await vi.waitFor(() =>
			expect(sent).toEqual([
				[
					{
						type: "text",
						text: `Open the editor for the draft campaign "${draft.campaign.title}" (id ${draft.campaign.id}).`,
					},
				],
			]),
		);

		bridge.onmessage = async () => ({ isError: true });
		button(root, "Edit").click();
		await vi.waitFor(() =>
			expect(root.querySelector('[role="alert"]')?.textContent).toBe(
				"Couldn't ask the chat to open it. Ask for the draft by name instead.",
			),
		);
	});

	it("has no footer on an ended campaign, and no way to end or share it", async () => {
		const { root } = await show(ended);
		const buttons = [...root.querySelectorAll("button")].map(
			(b) => b.textContent,
		);

		expect(root.querySelector(".ds-card-footer")).toBeNull();
		expect(buttons).not.toContain("End campaign");
		expect(buttons).not.toContain("Share link");
		// the card still renders: the ended note is in its body
		expect(endedNote(root)).toContain("no longer takes gifts");
	});
});

describe("a draft on a site without the publish switch", () => {
	const draft = {
		...RESULTS_LIVE,
		campaign: { ...RESULTS_LIVE.campaign, status: "draft" as const, url: null },
		programs: [{ id: "p-coats", name: "Coat fund" }],
	};

	it("sends the program picked in the card when it publishes", async () => {
		const { bridge, root } = await show(draft);
		const asked: unknown[] = [];
		bridge.oncalltool = async ({ name, arguments: args }) => {
			asked.push([name, args]);
			return { content: [], structuredContent: RESULTS_LIVE };
		};
		const select = root.querySelector("select");
		if (!select) throw new Error("no gifts select");

		select.value = "p-coats";
		select.dispatchEvent(new Event("input", { bubbles: true }));
		// Publish reads the pick from the render after the change
		await flush();
		button(root, "Publish").click();

		await vi.waitFor(() =>
			expect(asked).toEqual([
				["app_publish_campaign", { id: "c-winter", giftsGoTo: "p-coats" }],
			]),
		);
	});

	it("draws no gift figures or export, even with gifts", async () => {
		const { root } = await show(draft);

		expect(root.textContent).not.toContain("Average gift");
		expect(root.textContent).not.toContain("CSV");
	});
});

describe("a draft fresh from its preset", () => {
	it("shows its name, goal and end date with Publish", async () => {
		const { root } = await show(SHOT_CREATED);

		for (const part of ["Year-end giving 2026", "$12,000", "Dec 31, 2026"])
			expect(root.textContent).toContain(part);
		expect(button(root, "Publish").disabled).toBe(false);
	});

	it("draws the preset's own scene until a photo is added, then the photo", async () => {
		const scene = async (theme: "year_end" | "capital" | null) =>
			(
				await show({ ...SHOT_CREATED, picture: { ...PICTURE, theme } })
			).root.querySelector(".cover")?.innerHTML;

		expect(await scene("year_end")).not.toBe(await scene("capital"));
		expect(await scene(null)).toContain("ds-image-placeholder");

		const url = blobImage("storm");
		const { root } = await show({
			...SHOT_CREATED,
			picture: { ...PICTURE, url },
		});
		expect(root.querySelector(".cover img")?.getAttribute("src")).toBe(url);
	});

	it("lists what is left to do, and not the goal and end date it already shows", async () => {
		const { root } = await show(SHOT_CREATED);
		const checks = root.querySelector(".checks")?.textContent;

		expect(checks).toContain("A photo is added");
		expect(checks).toContain("The starter story is replaced");
		expect(checks).not.toContain("goal");
		expect(checks).not.toContain("end date");
	});

	it("says a photo is added when the site gives no address to draw it from", async () => {
		const checks = async (url: string | null) =>
			(
				await show({
					...SHOT_CREATED,
					picture: { url, theme: null, origins: PICTURE.origins },
					readiness: SHOT_CREATED.readiness.map((r) =>
						r.id === "photo" ? { ...r, done: true } : r,
					),
				})
			).root.querySelector(".checks")?.textContent;

		expect(await checks(null)).toContain("A photo is added");
		expect(await checks(blobImage("storm"))).not.toContain("A photo is added");
	});

	it("keeps a missing goal on the list", async () => {
		const { root } = await show({
			...SHOT_CREATED,
			campaign: { ...SHOT_CREATED.campaign, goal: null },
			readiness: SHOT_CREATED.readiness.map((r) =>
				r.id === "goal" ? { ...r, done: false } : r,
			),
		});

		expect(root.querySelector(".checks")?.textContent).toContain(
			"A goal is set",
		);
	});
});

describe("a campaign on a site with the publish switch", () => {
	const live = { ...RESULTS_LIVE, publishSwitch: true };
	const draft = {
		...live,
		campaign: { ...live.campaign, status: "draft" as const, url: null },
		programs: [{ id: "p-coats", name: "Coat fund" }],
		giftsGoTo: "p-coats",
	};
	type Bridge = Awaited<ReturnType<typeof show>>["bridge"];
	/** Answers the card's calls with `data`, and keeps what it asked for. */
	const answering = (bridge: Bridge, data: CampaignResultsData) => {
		const asked: unknown[] = [];
		bridge.oncalltool = async ({ name, arguments: args }) => {
			asked.push([name, args]);
			return { content: [], structuredContent: data };
		};
		return asked;
	};
	const announced = (root: HTMLElement) =>
		root.querySelector('.ds-sr-only[role="status"]')?.textContent;
	const REFUSED = "Nothing was changed: the site refused it.";
	/** Holds the card's next call until the returned `refuse` answers it with an error. */
	const refusing = (bridge: Bridge) => {
		let refuse = () => {};
		const held = new Promise<void>((resolve) => {
			refuse = resolve;
		});
		bridge.oncalltool = async () => {
			await held;
			return { isError: true, content: [{ type: "text", text: REFUSED }] };
		};
		return refuse;
	};
	const alertLine = (root: HTMLElement) =>
		root.querySelector('.error-line[role="alert"]')?.textContent;
	/** Opens the Unpublish confirm, presses its action from the keyboard's focus, and waits for the call to be in flight. */
	const pressUnpublish = async (root: HTMLElement) => {
		button(root, "Unpublish").click();
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(button(root, "Keep it live")),
		);
		const pressed = root.querySelector<HTMLButtonElement>(
			".confirm .row button:last-child",
		);
		if (!pressed) throw new Error("no confirm action");
		pressed.focus();
		pressed.click();
		await vi.waitFor(() =>
			expect(pressed.getAttribute("aria-busy")).toBe("true"),
		);
		return pressed;
	};

	it("publishes a draft without asking where the gifts go", async () => {
		const { bridge, root } = await show(draft);
		const asked = answering(bridge, live);

		expect(root.querySelector("select")).toBeNull();
		button(root, "Publish").click();

		await vi.waitFor(() => expect(announced(root)).toBe("Published."));
		expect(asked).toEqual([
			["app_publish_campaign", { id: "c-winter", giftsGoTo: null }],
		]);
	});

	it("unpublishes only once the operator confirms it in the card", async () => {
		const { bridge, root } = await show(live);
		const asked = answering(bridge, draft);

		button(root, "Unpublish").click();
		await vi.waitFor(() =>
			expect(root.querySelector(".confirm")?.textContent).toContain(
				"Donors can't see its page until you publish it again.",
			),
		);
		expect(asked).toEqual([]);
		root
			.querySelector<HTMLButtonElement>(".confirm .row button:last-child")
			?.click();

		await vi.waitFor(() => expect(announced(root)).toBe("Unpublished."));
		expect(asked).toEqual([
			[
				"app_publish_campaign",
				{ id: "c-winter", giftsGoTo: null, published: false },
			],
		]);
		expect(root.querySelector(".confirm")).toBeNull();
		for (const line of ["Donors can't see it", "Ends Dec 15, 2026"])
			expect(root.textContent).toContain(line);
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(root.querySelector("h2.title")),
		);
	});

	it("leaves no confirm open when an unpublished campaign is published again", async () => {
		const { bridge, root } = await show(live);
		answering(bridge, draft);
		button(root, "Unpublish").click();
		await vi.waitFor(() =>
			expect(root.querySelector(".confirm")).not.toBeNull(),
		);
		root
			.querySelector<HTMLButtonElement>(".confirm .row button:last-child")
			?.click();
		await vi.waitFor(() => expect(announced(root)).toBe("Unpublished."));

		answering(bridge, live);
		button(root, "Publish").click();

		await vi.waitFor(() => expect(announced(root)).toBe("Published."));
		expect(root.querySelector(".confirm")).toBeNull();
	});

	it("keeps an unpublished campaign's gift figures in view", async () => {
		const { root } = await show(draft);

		expect(root.textContent).toContain("Average gift");
	});

	it("draws no gift figures for a draft that has had no gifts", async () => {
		const { root } = await show({ ...draft, giftCount: 0, donors: 0 });

		expect(root.textContent).not.toContain("Average gift");
	});

	it("keeps the confirm open, with the reason and the focus, when unpublishing fails", async () => {
		const { bridge, root } = await show(live);
		const refuse = refusing(bridge);
		const pressed = await pressUnpublish(root);

		// browsers blur a natively disabled button; happy-dom may not, so check the attribute
		expect(pressed.disabled).toBe(false);
		expect(button(root, "Keep it live").disabled).toBe(false);
		refuse();

		await vi.waitFor(() => expect(alertLine(root)).toBe(REFUSED));
		expect(root.querySelector(".confirm-title")?.textContent).toMatch(
			/^Unpublish /,
		);
		expect(announced(root)).toBe("");
		expect(pressed.getAttribute("aria-disabled")).toBeNull();
		expect(document.activeElement).toBe(pressed);
	});

	it("leaves the confirm open on Escape while the unpublish is in flight", async () => {
		const { bridge, root } = await show(live);
		const refuse = refusing(bridge);
		const pressed = await pressUnpublish(root);
		const pressEscape = () =>
			pressed.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
			);

		pressEscape();
		refuse();
		await vi.waitFor(() => expect(alertLine(root)).toBe(REFUSED));
		expect(root.querySelector(".confirm")).not.toBeNull();

		pressEscape();
		await vi.waitFor(() => expect(root.querySelector(".confirm")).toBeNull());
	});

	it("clears a failed unpublish's reason when the End confirm opens", async () => {
		const { bridge, root } = await show(live);
		const refuse = refusing(bridge);
		await pressUnpublish(root);
		refuse();
		await vi.waitFor(() => expect(alertLine(root)).toBe(REFUSED));

		button(root, "End campaign").click();

		await vi.waitFor(() =>
			expect(root.querySelector(".confirm-title")?.textContent).toMatch(
				/^End /,
			),
		);
		expect(alertLine(root)).toBe("");
	});

	it("puts focus back on Unpublish when the confirm closes, and sends nothing", async () => {
		const { bridge, root } = await show(live);
		const asked = answering(bridge, draft);

		button(root, "Unpublish").click();
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(button(root, "Keep it live")),
		);
		button(root, "Keep it live").click();

		await vi.waitFor(() =>
			expect(document.activeElement).toBe(button(root, "Unpublish")),
		);
		expect(asked).toEqual([]);
	});

	it("shows one confirm at a time", async () => {
		const { root } = await show(live);

		button(root, "Unpublish").click();
		await vi.waitFor(() =>
			expect(root.querySelectorAll(".confirm")).toHaveLength(1),
		);
		button(root, "End campaign").click();

		await vi.waitFor(() =>
			expect(root.querySelector(".confirm-title")?.textContent).toMatch(
				/^End /,
			),
		);
		expect(root.querySelectorAll(".confirm")).toHaveLength(1);
		expect(document.activeElement).toBe(button(root, "Keep it live"));
	});

	it("offers no Unpublish anywhere else", async () => {
		const { root } = await show(RESULTS_LIVE);

		expect(() => button(root, "Unpublish")).toThrow("no button Unpublish");
	});
});

describe("the results card's groups", () => {
	it("draws no card inside the widget's card, the facts included", async () => {
		const { root } = await show(RESULTS_LIVE);
		expect(root.querySelectorAll("article.ds-card")).toHaveLength(1);
		expect(nestedCards(root)).toEqual([]);
		expect(root.querySelectorAll(".facts > .fact")).toHaveLength(3);
		expect([
			...cardRules("campaign-results/results.css", "facts"),
			...cardRules("campaign-results/results.css", "fact"),
			...cardRules("campaign-results/results.css", "fact-trend"),
		]).toEqual([]);
	});

	it("draws the end confirm as a plain group under a hairline, no notice card", async () => {
		const { root } = await show(RESULTS_LIVE);
		button(root, "End campaign").click();
		await vi.waitFor(() =>
			expect(root.querySelector(".confirm")).not.toBeNull(),
		);
		expect(nestedCards(root)).toEqual([]);
		expect([
			...cardRules("campaign-results/results.css", "confirm"),
			...cardRules("campaign-results/results.css", "confirm-title"),
		]).toEqual([]);
		expect(separatorRules("campaign-results/results.css", "confirm")).toEqual([
			".confirm { border-top: 1px solid var(--hairline) }",
		]);
	});
});

describe("campaign results type", () => {
	const styled = async (data: CampaignResultsData) => {
		applyStyles("ui/styles.css", "campaign-results/results.css");
		return (await show(data)).root;
	};
	const weight = (el: Element) =>
		({ normal: "400", bold: "700" })[getComputedStyle(el).fontWeight] ??
		getComputedStyle(el).fontWeight;
	const ownText = (el: Element) =>
		[...el.childNodes].some(
			(n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
		);

	it("sets display-face text only at the weights fonts-core cuts it to", async () => {
		const root = await styled(RESULTS_LIVE);
		const display = getComputedStyle(document.documentElement)
			.getPropertyValue("--font-display")
			.trim();
		const offCut = [...root.querySelectorAll("*")]
			.filter(
				(el) =>
					ownText(el) &&
					getComputedStyle(el).fontFamily === display &&
					!["600", "700"].includes(weight(el)),
			)
			.map((el) => `${el.className}: ${el.textContent?.trim()}`);
		expect(display).toContain("Red Hat Round Display");
		expect(offCut).toEqual([]);
	});

	it("sets the week-over-week badge in the face the status badge uses", async () => {
		const root = await styled(RESULTS_LIVE);
		const [status, trend] = [...root.querySelectorAll(".ds-badge")];
		expect(trend?.textContent).toMatch(/(Up|Down) \d+%/);
		expect(getComputedStyle(trend as Element).fontFamily).toBe(
			getComputedStyle(status as Element).fontFamily,
		);
	});

	const draftFooter = async () =>
		await styled({
			...RESULTS_LIVE,
			campaign: { ...RESULTS_LIVE.campaign, status: "draft", url: null },
			programs: [{ id: "p-coats", name: "Coat fund" }],
		});

	it("grows the gift select and the buttons to 44px on a touch host", async () => {
		const root = await draftFooter();
		const select = root.querySelector(".card-foot select") as Element;
		document.documentElement.setAttribute("data-touch", "");
		try {
			expect(getComputedStyle(select).minBlockSize).toBe("44px");
			expect(getComputedStyle(button(root, "Publish")).minBlockSize).toBe(
				"44px",
			);
		} finally {
			document.documentElement.removeAttribute("data-touch");
		}
		expect(getComputedStyle(select).minBlockSize).toBe(
			getComputedStyle(button(root, "Publish")).minBlockSize,
		);
	});

	it("sizes the draft footer's gift select to the buttons beside it, labelled like a field", async () => {
		const root = await draftFooter();
		const select = root.querySelector(".card-foot select");
		const label = root.querySelector(`label[for="${select?.id}"]`);
		const publish = button(root, "Publish");
		expect(publish.className).toContain("ds-btn");
		// the registry button's 9-spacing-unit height, as happy-dom leaves the calc
		// unresolved; an unapplied rule reads "", which the pattern rejects
		const nineUnits = /\* 9\)$/;
		expect(getComputedStyle(publish).minBlockSize).toMatch(nineUnits);
		expect(getComputedStyle(select as Element).minBlockSize).toMatch(nineUnits);
		expect(getComputedStyle(label as Element).fontWeight).toBe("500");
	});

	it("draws End campaign as the registry's destructive outline, not the secondary button", async () => {
		const root = await styled(RESULTS_LIVE);
		const end = button(root, "End campaign");
		const secondary = button(root, "View page");
		expect(end.classList.contains("ds-btn")).toBe(true);
		expect(end.classList.contains("ds-btn-destructive-outline")).toBe(true);
		expect(secondary.classList.contains("ds-btn-secondary")).toBe(true);

		// button-css sets the outline's fill to transparent and the secondary's to a gray step
		const endFill = getComputedStyle(end).backgroundColor;
		expect(endFill).toMatch(
			/^(transparent|rgba\(0, ?0, ?0, ?0\)|rgb\(0 0 0 \/ 0\))$/,
		);
		expect(endFill).not.toBe(getComputedStyle(secondary).backgroundColor);
	});

	it("sets the ended status badge in the card's status slot as the outline badge", async () => {
		const root = await styled({
			...RESULTS_LIVE,
			campaign: { ...RESULTS_LIVE.campaign, status: "ended" },
		});
		const badge = root.querySelector(
			".head > .ds-card-status > .ds-badge-outline",
		);
		expect(badge?.textContent).toBe("Ended");
		expect(badge?.classList.contains("ds-badge")).toBe(true);
	});

	it("keeps a live campaign's status badge out of the outline variant", async () => {
		const root = await styled(RESULTS_LIVE);
		const badge = root.querySelector(".head > .ds-card-status > .ds-badge");
		expect(badge?.textContent).toBe("Live");
		expect(badge?.classList.contains("ds-badge-outline")).toBe(false);
	});
});

describe("campaign results trend", () => {
	const usd = (amount: string) => ({ amount, currency: "USD" });
	const series = (...amounts: string[]) =>
		amounts.map((amount, i) => ({
			date: `2026-10-${String(i + 1).padStart(2, "0")}`,
			total: usd(amount),
		}));
	const trend = (root: HTMLElement) => {
		const block = root.querySelector(".ds-trend");
		if (!block) throw new Error("no trend block");
		return {
			badge: block.querySelector(".ds-trend-main .ds-badge"),
			note: block.querySelector(".ds-trend-note")?.textContent,
		};
	};

	// previous week $100, last week $150 / $75 / $100
	const PREVIOUS = ["10", "10", "10", "10", "10", "25", "25"];
	const weeks = (last: string[]) => ({
		...RESULTS_LIVE,
		daily: series(...PREVIOUS, ...last),
	});
	const glyphPath = (badge: Element | null | undefined) =>
		badge?.querySelector("svg.ds-trend-glyph path")?.getAttribute("d");

	it("shows a success badge with an upward glyph and the week before", async () => {
		const { root } = await show(weeks(["50", "0", "0", "0", "0", "0", "100"]));
		const { badge, note } = trend(root);
		expect(badge?.textContent).toBe("Up 50%");
		expect(badge?.classList.contains("ds-badge-success")).toBe(true);
		expect(badge?.classList.contains("ds-badge-warning")).toBe(false);
		expect(note).toBe("Previous 7 days: $100");
		const glyph = badge?.querySelector("svg.ds-trend-glyph");
		expect(glyph?.getAttribute("aria-hidden")).toBe("true");
		expect(glyphPath(badge)).toBe("M16 7h6v6");
	});

	it("shows a warning badge with a downward glyph for a falling week", async () => {
		const { root } = await show(weeks(["75", "0", "0", "0", "0", "0", "0"]));
		const { badge, note } = trend(root);
		expect(badge?.textContent).toBe("Down 25%");
		expect(badge?.classList.contains("ds-badge-warning")).toBe(true);
		expect(badge?.classList.contains("ds-badge-success")).toBe(false);
		expect(note).toBe("Previous 7 days: $100");
	});

	it("draws the rising arrow for a rising week and the falling arrow for a falling one", async () => {
		const up = await show(weeks(["50", "0", "0", "0", "0", "0", "100"]));
		expect(glyphPath(trend(up.root).badge)).toBe("M16 7h6v6");
		const down = await show(weeks(["75", "0", "0", "0", "0", "0", "0"]));
		expect(glyphPath(trend(down.root).badge)).toBe("M16 17h6v-6");
	});

	it("draws no badge when a week rounds to no change, but shows one at 1%", async () => {
		const prev = ["10", "10", "10", "10", "10", "25", "25"];
		const rounded = await show({
			...RESULTS_LIVE,
			daily: series(...prev, "100.40", "0", "0", "0", "0", "0", "0"),
		});
		expect(trend(rounded.root).badge).toBeNull();
		const one = await show(weeks(["101", "0", "0", "0", "0", "0", "0"]));
		expect(trend(one.root).badge?.textContent).toBe("Up 1%");
	});

	it("keeps the cents of a fractional previous total in the note", async () => {
		const { root } = await show({
			...RESULTS_LIVE,
			daily: series(
				...["10", "10", "10", "10", "10", "25", "25.50"],
				...["50", "0", "0", "0", "0", "0", "100"],
			),
		});
		expect(trend(root).note).toBe("Previous 7 days: $100.50");
	});

	it("draws no badge for a flat week, but still names the week before", async () => {
		const { root } = await show(weeks(["100", "0", "0", "0", "0", "0", "0"]));
		const { badge, note } = trend(root);
		expect(badge).toBeNull();
		expect(note).toBe("Previous 7 days: $100");
	});

	it("names the sparkline for what it plots", async () => {
		const { root } = await show(weeks(["50", "0", "0", "0", "0", "0", "100"]));
		expect(
			root
				.querySelector('.ds-trend svg[role="img"]')
				?.getAttribute("aria-label"),
		).toBe("Amount raised per day over the last 14 days");
	});

	it("plots the daily amounts, the last seven days emphasized", async () => {
		const { root } = await show(weeks(["50", "0", "0", "0", "0", "0", "100"]));
		const points = (cls: string) =>
			root
				.querySelector(`.ds-trend .${cls}`)
				?.getAttribute("points")
				?.split(" ");
		const before = points("ds-spark-before");
		const recent = points("ds-spark-recent");
		expect(before).toHaveLength(8);
		expect(recent).toHaveLength(7);
		// amounts 10 and 100 against a max of 100, never gift counts
		expect(before?.[0]).toBe("0.0,27.2");
		expect(recent?.[6]).toBe("140.0,2.0");
	});

	it("groups the trend under its 'Last 7 days' label", async () => {
		const { root } = await show(weeks(["50", "0", "0", "0", "0", "0", "100"]));
		const group = root.querySelector('.ds-trend[role="group"]');
		const labelId = group?.getAttribute("aria-labelledby");
		expect(labelId).toBeTruthy();
		expect(document.getElementById(labelId ?? "")?.textContent).toBe(
			"Last 7 days",
		);
	});

	it("leaves the trend out once the campaign has ended", async () => {
		const live = await show(weeks(["50", "0", "0", "0", "0", "0", "100"]));
		expect(live.root.querySelector(".ds-trend")).not.toBeNull();
		const { root } = await show({
			...weeks(["50", "0", "0", "0", "0", "0", "100"]),
			campaign: { ...RESULTS_LIVE.campaign, status: "ended" },
		});
		expect(root.querySelector(".ds-trend")).toBeNull();
	});

	it("gives donors and the average gift their own figures", async () => {
		const { root } = await show(RESULTS_LIVE);
		const facts = [...root.querySelectorAll("dl.fact")].map((dl) => ({
			term: dl.querySelector("dt")?.textContent,
			figure: dl.querySelector(".fact-figure")?.textContent,
			sub: dl.querySelector(".fact-sub")?.textContent,
		}));
		expect(facts).toEqual([
			{ term: "Donors", figure: "87", sub: "102 gifts" },
			{ term: "Average gift", figure: "$31.77", sub: "Median $25" },
		]);
	});

	it("puts the trend in its own group of the facts row, after donors and the average gift", async () => {
		const { root } = await show(RESULTS_LIVE);
		const tiles = [...(root.querySelector(".facts")?.children ?? [])];
		expect(tiles.map((t) => t.classList.contains("fact-trend"))).toEqual([
			false,
			false,
			true,
		]);
		expect(tiles[2]?.querySelector(".ds-trend")).not.toBeNull();
	});

	it("draws no badge when the week before took nothing", async () => {
		const { root } = await show({
			...RESULTS_LIVE,
			daily: series(...Array(7).fill("0.00"), ...Array(7).fill("5.00")),
		});
		const { badge, note } = trend(root);
		expect(badge).toBeNull();
		expect(note).toBe("Nothing in the 7 days before");
	});

	// the model schema fixes `daily` at 14 days, so a shorter series reaches
	// Facts only by direct render
	it("says there are too few days to compare under 14, even when all of them are zero", () => {
		for (const days of [
			series("5", "5", "5", "5", "5", "5", "5", "5", "5", "5"),
			series(...Array(13).fill("0.00")),
		]) {
			const root = mount(<Facts data={{ ...RESULTS_LIVE, daily: days }} />);
			const { badge, note } = trend(root);
			expect(note).toBe("Not enough days to compare");
			expect(badge).toBeNull();
		}
	});

	it("compares from exactly 14 days", async () => {
		const { root } = await show({
			...RESULTS_LIVE,
			daily: series(...Array(14).fill("5.00")),
		});
		expect(trend(root).note).toBe("Previous 7 days: $35");
	});
});

describe("screenshot fixtures for the results trend", () => {
	// scripts/widget-shots.ts reads these; they must keep showing what they're named for
	const fixture = (name: string) => {
		const reply = FIXTURES["campaign-results"]?.[name]?.result;
		if (!reply || !("structuredContent" in reply)) {
			throw new Error(`no ${name} fixture`);
		}
		return CampaignResultsData.parse(reply.structuredContent);
	};
	const badge = (root: HTMLElement) =>
		root.querySelector(".ds-trend .ds-trend-main .ds-badge");

	it("live rises", async () => {
		const { root } = await show(fixture("live"));
		expect(badge(root)?.textContent).toMatch(/^Up \d+%$/);
	});

	it("live-down falls", async () => {
		const { root } = await show(fixture("live-down"));
		expect(badge(root)?.textContent).toMatch(/^Down \d+%$/);
	});

	it("live-flat shows no change badge", async () => {
		const { root } = await show(fixture("live-flat"));
		expect(root.querySelector(".ds-trend")).not.toBeNull();
		expect(badge(root)).toBeNull();
	});
});
