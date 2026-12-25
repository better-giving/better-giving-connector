/** @jsxImportSource hono/jsx/dom */
// @vitest-environment happy-dom
import type {
	AppBridge,
	McpUiHostContext,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EDITOR } from "../../../test/widget-host/fixtures";
import { CampaignEditorData } from "../model";
import { applyStyles, mount, sheetText, startHost } from "../test-dom";
import { renderWidget } from "../ui/widget";
import { CampaignEditor } from "./editor";
import { ADDABLE_BLOCKS } from "./labels";
import { Outline } from "./outline";

type Call = { name: string; args: Record<string, unknown> };
type Answer = Awaited<ReturnType<NonNullable<AppBridge["oncalltool"]>>>;

const calls: Call[] = [];
beforeEach(() => {
	calls.length = 0;
});

const LIVE: CampaignEditorData = {
	...EDITOR,
	campaign: { ...EDITOR.campaign, status: "published" },
};

const answer = (data: CampaignEditorData): Answer => ({
	content: [{ type: "text", text: "ok" }],
	structuredContent: data,
});

async function show(
	data: CampaignEditorData,
	respond: (call: Call) => Answer = () => answer(data),
	context: McpUiHostContext = {},
) {
	const { bridge, host } = await startHost({ context });
	bridge.oncalltool = async ({ name, arguments: args = {} }) => {
		const call = { name, args };
		calls.push(call);
		return respond(call);
	};
	document.body.replaceChildren();
	const root = document.createElement("div");
	document.body.append(root);
	renderWidget(root, host, CampaignEditorData, CampaignEditor, "Loading…");
	await bridge.sendToolResult({ content: [], structuredContent: data });
	await vi.waitFor(() => expect(root.querySelector(".editor")).not.toBeNull());
	return root;
}

const buttons = (root: HTMLElement) =>
	[...root.querySelectorAll("button")].map((b) => b.textContent);

async function editField(root: HTMLElement) {
	const field = root.querySelector<HTMLInputElement>(
		".editor-fields input, .editor-fields textarea",
	);
	if (!field) throw new Error("no field");
	field.value = "Changed";
	field.dispatchEvent(new Event("input", { bubbles: true }));
}

async function clickButton(root: HTMLElement, label: string) {
	const button = [...root.querySelectorAll("button")].find(
		(b) => b.textContent === label,
	);
	await vi.waitFor(() => {
		expect(button).toBeDefined();
		expect(button?.disabled).toBe(false);
	});
	button?.click();
}

async function saveAnEdit(root: HTMLElement) {
	await editField(root);
	await clickButton(root, "Save");
}

const status = (root: HTMLElement) =>
	root.querySelector('[role="status"]')?.textContent;

const saves = () => calls.filter((c) => c.name === "app_save_campaign_edit");

describe("the campaign editor on a live campaign", () => {
	it("says a Platform save waits as a draft, and offers to publish it", async () => {
		const root = await show({ ...LIVE, draftsLiveEdits: true });

		expect(buttons(root)).toContain("Publish changes");
		await saveAnEdit(root);

		await vi.waitFor(() => expect(status(root)).toBe("Saved as a draft."));
	});

	it("says a Standalone save is saved, with nothing left to publish", async () => {
		const root = await show({ ...LIVE, draftsLiveEdits: false });

		expect(buttons(root)).not.toContain("Publish changes");
		await saveAnEdit(root);

		await vi.waitFor(() =>
			expect(status(root)).toBe("Saved. Donors see it now."),
		);
	});

	it("doesn't say donors see a save the site holds until the next publish", async () => {
		const root = await show({ ...LIVE, draftsLiveEdits: false }, () =>
			answer({ ...LIVE, draftsLiveEdits: false, holdsLiveEdits: true }),
		);

		await saveAnEdit(root);

		await vi.waitFor(() =>
			expect(status(root)).toBe(
				"Saved. Donors see it once the campaign is published again.",
			),
		);
	});

	it("doesn't say donors see a save to a campaign unpublished since it was opened", async () => {
		const root = await show({ ...LIVE, draftsLiveEdits: false }, () =>
			answer({ ...EDITOR, draftsLiveEdits: false }),
		);

		await saveAnEdit(root);

		await vi.waitFor(() => expect(status(root)).toBe("Saved."));
	});
});

describe("the campaign editor on an unpublished campaign", () => {
	it("says a Standalone save is saved, and nothing about donors", async () => {
		const root = await show({ ...EDITOR, draftsLiveEdits: false });

		await saveAnEdit(root);

		await vi.waitFor(() => expect(status(root)).toBe("Saved."));
	});
});

describe("the campaign editor and the draft revision", () => {
	const PENDING: CampaignEditorData = {
		...LIVE,
		draftsLiveEdits: true,
		pendingDraft: true,
		draftRevision: 3,
	};
	const CHANGED =
		"This draft changed elsewhere since you opened it. Open it again to see the latest.";
	const refuse = (): Answer => ({
		isError: true,
		content: [{ type: "text", text: CHANGED }],
	});

	it("saves with the revision it was opened with, then with the one each save returned", async () => {
		const root = await show(PENDING, () =>
			answer({ ...PENDING, draftRevision: 4 }),
		);

		await saveAnEdit(root);
		await vi.waitFor(() => expect(status(root)).toBe("Saved as a draft."));
		expect(saves()[0]?.args.draftRevision).toBe(3);

		await saveAnEdit(root);
		await vi.waitFor(() => expect(saves()).toHaveLength(2));
		expect(saves()[1]?.args.draftRevision).toBe(4);
	});

	it("discards with the current revision", async () => {
		const root = await show(PENDING, () =>
			answer({ ...PENDING, pendingDraft: false, draftRevision: null }),
		);

		await clickButton(root, "Discard draft edits");

		await vi.waitFor(() => expect(status(root)).toBe("Draft edits discarded."));
		const discard = calls.find((c) => c.name === "app_discard_campaign_draft");
		expect(discard?.args).toEqual({
			id: PENDING.campaign.id,
			draftRevision: 3,
		});
	});

	it("shows a refused save's message, keeps the edits and does not say saved", async () => {
		const root = await show(PENDING, refuse);

		await saveAnEdit(root);

		await vi.waitFor(() =>
			expect(root.querySelector(".error-line")?.textContent).toBe(CHANGED),
		);
		expect(root.querySelector(".editor-saved")?.textContent).toBe(
			"Unsaved changes",
		);
		expect(status(root)).toBe("");
		expect(
			root.querySelector<HTMLInputElement>(
				".editor-fields input, .editor-fields textarea",
			)?.value,
		).toBe("Changed");
	});

	it("shows a refused discard's message and keeps the unsaved edits", async () => {
		const root = await show(PENDING, refuse);

		await editField(root);
		await clickButton(root, "Discard draft edits");

		await vi.waitFor(() =>
			expect(root.querySelector(".error-line")?.textContent).toBe(CHANGED),
		);
		expect(root.querySelector(".editor-saved")?.textContent).toBe(
			"Unsaved changes",
		);
		expect(status(root)).toBe("");
	});

	it("offers no Discard when the data shows no pending draft", async () => {
		const root = await show({
			...LIVE,
			pendingDraft: false,
			draftRevision: null,
		});

		expect(buttons(root)).not.toContain("Discard draft edits");
	});
});

describe("campaign editor preview", () => {
	it("sets the preview in the registry's Red Hat, headings in the display face", async () => {
		applyStyles("tokens.css", "ui/styles.css", "campaign-editor/editor.css");
		const root = await show(EDITOR);
		const preview = root.querySelector(".preview");
		const face = getComputedStyle(preview as Element).fontFamily;
		const headings = [...(preview?.querySelectorAll("h1, h2, h3") ?? [])].map(
			(h) => getComputedStyle(h).fontFamily,
		);
		expect(face).toMatch(/^"?Red Hat Round Text/);
		expect(headings.length).toBeGreaterThan(0);
		expect(new Set(headings)).toEqual(
			new Set([expect.stringMatching(/^"?Red Hat Round Display/)]),
		);
	});
});

describe("campaign editor row buttons", () => {
	it("draws the up, down and remove buttons as the registry's bare icon buttons", async () => {
		const root = await show(EDITOR, () => answer(EDITOR));
		const row = root.querySelector(".outline-item");
		const name = row?.querySelector(".outline-label")?.textContent;
		const buttons = [...(row?.querySelectorAll("button.ds-icon-bare") ?? [])];
		expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
			`Move ${name} up`,
			`Move ${name} down`,
			`Remove ${name}`,
		]);
		for (const b of buttons) {
			expect(b.getAttribute("type")).toBe("button");
			expect(b.textContent).toBe("");
			expect(b.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
		}
	});

	// happy-dom resolves no var(), so the hit area's rules are read from the sheets
	const rule = (sheet: string, selector: string) =>
		new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`).exec(
			sheetText(sheet),
		)?.[1];

	it("spaces the three buttons so their hit areas stay inside the group", async () => {
		const root = await show(EDITOR, () => answer(EDITOR));
		for (const row of root.querySelectorAll(".outline-item")) {
			const group = row.querySelector(".outline-actions");
			expect(
				group?.querySelectorAll(":scope > button.ds-icon-bare"),
			).toHaveLength(3);
		}
		const editor = "campaign-editor/editor.css";
		expect(rule(editor, "\\.outline-actions > \\.ds-icon-bare::after")).toMatch(
			/inset:\s*calc\(\(100% - var\(--outline-hit\)\) \/ 2\);/,
		);
		expect(rule(editor, "\\.outline-actions > \\.ds-icon-bare")).toMatch(
			/margin-inline:\s*calc\(\(var\(--outline-hit\) - var\(--ds-icon\)\) \/ 2\);/,
		);
		// the margin reads the glyph size where the registry declares it
		expect(sheetText("registry/styles/variables.css")).toMatch(
			/^\s*--ds-icon:/m,
		);
	});

	describe("the hit area", () => {
		const hit = async (touch: boolean) => {
			applyStyles("tokens.css", "ui/styles.css", "campaign-editor/editor.css");
			const root = await show(EDITOR, () => answer(EDITOR), {
				deviceCapabilities: { touch },
			});
			const group = root.querySelector(".outline-actions") as Element;
			return {
				marked: document.documentElement.hasAttribute("data-touch"),
				size: getComputedStyle(group).getPropertyValue("--outline-hit").trim(),
			};
		};

		it("grows to the touch height when the host reports touch", async () => {
			const touch = await hit(true);
			const plain = await hit(false);
			expect(touch.marked).toBe(true);
			expect(plain.marked).toBe(false);
			expect(touch.size).toBe("44px");
			expect(plain.size).not.toBe("44px");
		});
	});

	const labels = (root: HTMLElement) =>
		[...root.querySelectorAll(".outline-label")].map((l) => l.textContent);
	const rowButton = (root: HTMLElement, name: string) => {
		const button = root.querySelector<HTMLButtonElement>(
			`button[aria-label="${name}"]`,
		);
		if (!button) throw new Error(`no button named ${name}`);
		return button;
	};

	const isOff = (button: HTMLButtonElement) =>
		button.getAttribute("aria-disabled") === "true";

	it("marks only the first row's Move up and the last row's Move down as off, and keeps them focusable", async () => {
		const root = await show(EDITOR, () => answer(EDITOR));
		const names = labels(root);
		const first = names[0];
		const last = names.at(-1);
		expect(isOff(rowButton(root, `Move ${first} up`))).toBe(true);
		expect(isOff(rowButton(root, `Move ${first} down`))).toBe(false);
		expect(isOff(rowButton(root, `Move ${last} down`))).toBe(true);
		expect(isOff(rowButton(root, `Move ${last} up`))).toBe(false);
		const all = [
			...root.querySelectorAll<HTMLButtonElement>(".outline-actions button"),
		];
		expect(all.filter((b) => b.disabled)).toEqual([]);
		expect(all.filter((b) => !isOff(b))).toHaveLength(names.length * 3 - 2);
	});

	it("ignores a press on an end row's off button and keeps focus on it", async () => {
		const names = labels(await show(EDITOR, () => answer(EDITOR)));
		for (const name of [`Move ${names[0]} up`, `Move ${names.at(-1)} down`]) {
			const root = await show(EDITOR, () => answer(EDITOR));
			const button = rowButton(root, name);
			button.focus();
			button.click();
			// selecting a row is a live state change; once its render lands, any
			// render the off press queued has landed too
			const pick = () => root.querySelectorAll(".outline-pick")[1];
			expect(pick()?.getAttribute("aria-current")).toBeNull();
			(pick() as HTMLButtonElement).click();
			await vi.waitFor(() =>
				expect(pick()?.getAttribute("aria-current")).toBe("true"),
			);
			expect(labels(root)).toEqual(names);
			expect(document.activeElement).toBe(button);
		}
	});

	it("marks exactly the selected row with aria-current, never aria-pressed, and moves the mark on a pick", async () => {
		const root = await show(EDITOR, () => answer(EDITOR));
		const picks = () => [
			...root.querySelectorAll<HTMLButtonElement>(".outline-pick"),
		];
		const current = () =>
			picks().filter((p) => p.getAttribute("aria-current") === "true");
		const [first, second] = picks();
		expect(picks().length).toBeGreaterThan(1);
		expect(current()).toEqual([first]);
		expect(picks().filter((p) => p.hasAttribute("aria-pressed"))).toEqual([]);

		second?.click();
		await vi.waitFor(() => expect(current()).toEqual([second]));
		expect(first?.hasAttribute("aria-current")).toBe(false);
		expect(picks().filter((p) => p.hasAttribute("aria-pressed"))).toEqual([]);
	});

	it("calls onMove for a middle row's buttons and never for an end row's off button", () => {
		const onMove = vi.fn();
		const items = ["a", "b", "c"].map((key) => ({ key, label: key }));
		const root = mount(
			<Outline
				items={items}
				selected={0}
				onSelect={() => {}}
				onMove={onMove}
			/>,
		);
		rowButton(root, "Move a up").click();
		rowButton(root, "Move c down").click();
		expect(onMove).not.toHaveBeenCalled();

		rowButton(root, "Move b up").click();
		expect(onMove).toHaveBeenCalledExactlyOnceWith(1, 0);
	});

	it("moves focus with the row, onto its off Move up at the top", async () => {
		const root = await show(EDITOR, () => answer(EDITOR));
		const [a, b, ...rest] = labels(root);
		const up = rowButton(root, `Move ${b} up`);
		up.focus();
		up.click();
		await vi.waitFor(() => expect(labels(root)).toEqual([b, a, ...rest]));
		const moved = rowButton(root, `Move ${b} up`);
		expect(isOff(moved)).toBe(true);
		await vi.waitFor(() => expect(document.activeElement).toBe(moved));
	});

	it("keeps focus on a Remove after a row goes: the next row's, else the previous row's, else Add block", async () => {
		const root = await show(EDITOR, () => answer(EDITOR));
		const removeFocused = async (name: string) => {
			const before = labels(root).length;
			const button = rowButton(root, `Remove ${name}`);
			button.focus();
			button.click();
			await vi.waitFor(() => expect(labels(root)).toHaveLength(before - 1));
		};
		const names = labels(root);
		expect(names.length).toBeGreaterThanOrEqual(3);

		await removeFocused(names[0] as string);
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(
				rowButton(root, `Remove ${names[1]}`),
			),
		);

		await removeFocused(names.at(-1) as string);
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(
				rowButton(root, `Remove ${names.at(-2)}`),
			),
		);

		while (labels(root).length > 0)
			await removeFocused(labels(root)[0] as string);
		await vi.waitFor(() =>
			expect(document.activeElement?.textContent).toBe("+ Add block"),
		);
	});

	it("moves rows up and down and removes one, and saves the resulting order", async () => {
		const root = await show(EDITOR, () => answer(EDITOR));
		const [a, b, c, ...rest] = labels(root);

		rowButton(root, `Move ${b} up`).click();
		await vi.waitFor(() => expect(labels(root)).toEqual([b, a, c, ...rest]));

		rowButton(root, `Move ${a} down`).click();
		await vi.waitFor(() => expect(labels(root)).toEqual([b, c, a, ...rest]));

		rowButton(root, `Remove ${c}`).click();
		await vi.waitFor(() => expect(labels(root)).toEqual([b, a, ...rest]));

		await clickButton(root, "Save");
		await vi.waitFor(() => expect(saves()).toHaveLength(1));
		const page = saves()[0]?.args.page as { blocks: { type: string }[] };
		// the fixture's blocks run hero, story, goal, donate, faq
		expect(page.blocks.map((block) => block.type)).toEqual([
			"story",
			"hero",
			"donate",
			"faq",
		]);
	});
});

describe("campaign editor Replace photo", () => {
	it("is described by its help, and a button without one is undescribed", async () => {
		applyStyles("ui/styles.css", "campaign-editor/editor.css");
		const root = await show({
			...EDITOR,
			page: { pageKind: "content", content: { heading: "Clean water" } },
		});
		[...root.querySelectorAll("button")]
			.find((b) => b.textContent?.includes("Hero photo"))
			?.click();
		const replace = await vi.waitFor(() => {
			const found = [...root.querySelectorAll("button")].find(
				(b) => b.textContent === "Replace photo",
			);
			if (!found) throw new Error("no Replace photo button");
			return found;
		});
		const describedBy = replace.getAttribute("aria-describedby");
		if (!describedBy) throw new Error("Replace photo has no aria-describedby");
		const help = document.getElementById(describedBy);
		expect(help?.classList.contains("ds-field-help")).toBe(true);
		expect(help?.textContent).toBe(
			"Opens a one-time upload page. Reopen the editor afterwards to see the new photo.",
		);
		expect(help?.closest(".ds-field")).toBe(replace.closest(".ds-field"));
		// the registry's full-width button, filling its column
		expect(replace.parentElement?.classList.contains("ds-field")).toBe(true);
		expect(replace.classList.contains("ds-btn-full")).toBe(true);

		const save = [...root.querySelectorAll("button")].find(
			(b) => b.textContent === "Save",
		);
		expect(save?.hasAttribute("aria-describedby")).toBe(false);
	});
});

describe("campaign editor tier amounts", () => {
	async function openAmounts(root: HTMLElement) {
		const donationForm = [...root.querySelectorAll("button")].find((b) =>
			b.textContent?.includes("Donation form"),
		);
		donationForm?.click();
		return vi.waitFor(() => {
			const fields = [
				...root.querySelectorAll<HTMLInputElement>('input[type="number"]'),
			];
			expect(fields.length).toBeGreaterThan(0);
			return fields;
		});
	}

	const type = (field: HTMLInputElement | undefined, value: string) => {
		if (!field) throw new Error("no amount field");
		field.value = value;
		field.dispatchEvent(new Event("input", { bubbles: true }));
	};

	it("accepts any decimal, so the field is never marked invalid for its step", async () => {
		const root = await show({
			...EDITOR,
			page: {
				pageKind: "content",
				content: { tiers: [{ amountMinor: 2500, buys: "A coat" }] },
			},
		});
		const [amount] = await openAmounts(root);
		if (!amount) throw new Error("no amount field");
		expect(amount.getAttribute("step")).toBe("any");
		amount.value = "12.345";
		expect(amount.validity.stepMismatch).toBe(false);
	});

	it("saves a whole yen amount but not a fractional one", async () => {
		const tiers = [
			{ amountMinor: 2500, buys: "A coat" },
			{ amountMinor: 5000, buys: "Boots" },
		];
		const root = await show({
			...EDITOR,
			formAmounts: [{ amount: "2500", currency: "JPY" }],
			page: { pageKind: "content", content: { tiers } },
		});
		const [first, second] = await openAmounts(root);
		expect(first?.getAttribute("step")).toBe("1");

		type(first, "1.5");
		type(second, "7");
		await clickButton(root, "Save");

		await vi.waitFor(() => expect(saves()).toHaveLength(1));
		expect(saves()[0]?.args.page).toEqual({
			pageKind: "content",
			content: {
				tiers: [
					{ amountMinor: 2500, buys: "A coat" },
					{ amountMinor: 7, buys: "Boots" },
				],
			},
		});
	});
});

describe("the editor's preview size", () => {
	const chips = (root: HTMLElement) => [
		...root.querySelectorAll<HTMLButtonElement>(
			'.ds-choice-chips[role="radiogroup"] > .ds-choice-chip[role="radio"]',
		),
	];
	const state = (root: HTMLElement) =>
		chips(root).map((c) => [
			c.textContent,
			c.getAttribute("aria-checked"),
			c.tabIndex,
		]);
	const press = (el: Element | undefined, key: string) =>
		el?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

	it("is a named radiogroup of choice chips with one tab stop", async () => {
		const root = await show(EDITOR);
		expect(
			root.querySelector('[role="radiogroup"]')?.getAttribute("aria-label"),
		).toBe("Preview size");
		expect(state(root)).toEqual([
			["Desktop", "true", 0],
			["Phone", "false", -1],
		]);
		expect(root.querySelector(".preview-desktop")).not.toBeNull();
	});

	it("moves and selects with the arrows, wrapping, and follows a press", async () => {
		const root = await show(EDITOR);
		chips(root)[0]?.focus();
		press(chips(root)[0], "ArrowRight");
		await vi.waitFor(() =>
			expect(state(root)).toEqual([
				["Desktop", "false", -1],
				["Phone", "true", 0],
			]),
		);
		expect(document.activeElement).toBe(chips(root)[1]);
		expect(root.querySelector(".preview-phone")).not.toBeNull();

		press(chips(root)[1], "ArrowDown");
		await vi.waitFor(() => expect(state(root)[0]?.[1]).toBe("true"));
		expect(document.activeElement).toBe(chips(root)[0]);

		press(chips(root)[0], "ArrowLeft");
		await vi.waitFor(() => expect(state(root)[1]?.[1]).toBe("true"));

		chips(root)[0]?.click();
		await vi.waitFor(() => expect(state(root)[0]?.[1]).toBe("true"));
		expect(root.querySelector(".preview-desktop")).not.toBeNull();
	});
});

describe("the editor's Add block menu", () => {
	const toggle = (root: HTMLElement) => {
		const button = [...root.querySelectorAll("button")].find(
			(b) => b.textContent === "+ Add block",
		);
		if (!button) throw new Error("no Add block button");
		return button;
	};
	const menu = (root: HTMLElement) =>
		root.querySelector('ul[aria-label="Block types"]');
	const rows = (root: HTMLElement) =>
		[...root.querySelectorAll(".outline-label")].map((l) => l.textContent);

	it("opens and closes its menu with aria-expanded following", async () => {
		const root = await show(EDITOR);
		expect(toggle(root).getAttribute("aria-expanded")).toBe("false");
		expect(menu(root)).toBeNull();

		toggle(root).click();
		await vi.waitFor(() => expect(menu(root)).not.toBeNull());
		expect(toggle(root).getAttribute("aria-expanded")).toBe("true");
		expect(
			[...(menu(root)?.querySelectorAll("li > button") ?? [])].map(
				(b) => b.textContent,
			),
		).toEqual([
			"Hero photo",
			"Title & story",
			"Goal bar",
			"Donation form",
			"FAQ",
		]);

		toggle(root).click();
		await vi.waitFor(() => expect(menu(root)).toBeNull());
		expect(toggle(root).getAttribute("aria-expanded")).toBe("false");
	});

	it("adds the picked block as a new last row and closes the menu", async () => {
		const root = await show(EDITOR);
		const before = rows(root);
		toggle(root).click();
		await vi.waitFor(() => expect(menu(root)).not.toBeNull());
		const pick = [...(menu(root)?.querySelectorAll("button") ?? [])].find(
			(b) => b.textContent === "Goal bar",
		);
		pick?.click();
		await vi.waitFor(() => expect(rows(root)).toHaveLength(before.length + 1));
		expect(rows(root).slice(0, -1)).toEqual(before);
		expect(rows(root).at(-1)).toBe("Goal bar");
		expect(menu(root)).toBeNull();
		expect(toggle(root).getAttribute("aria-expanded")).toBe("false");
	});

	it.each(["Hero photo", "Donation form", "FAQ"])(
		"adds %s and returns focus to Add block after a pick",
		async (label) => {
			const root = await show(EDITOR);
			const before = rows(root);
			toggle(root).click();
			await vi.waitFor(() => expect(menu(root)).not.toBeNull());
			const pick = [...(menu(root)?.querySelectorAll("button") ?? [])].find(
				(b) => b.textContent === label,
			) as HTMLButtonElement;
			pick.focus();
			pick.click();
			await vi.waitFor(() => expect(menu(root)).toBeNull());
			expect(rows(root)).toHaveLength(before.length + 1);
			expect(rows(root).slice(0, -1)).toEqual(before);
			expect(rows(root).at(-1)).toBe(label);
			expect(document.activeElement).toBe(toggle(root));
		},
	);

	it("closes on Escape from inside the menu and returns focus to Add block", async () => {
		const root = await show(EDITOR);
		toggle(root).click();
		await vi.waitFor(() => expect(menu(root)).not.toBeNull());
		const count = menu(root)?.querySelectorAll("button").length ?? 0;
		expect(count).toBe(ADDABLE_BLOCKS.length);
		for (let i = 0; i < count; i++) {
			if (!menu(root)) {
				toggle(root).click();
				await vi.waitFor(() => expect(menu(root)).not.toBeNull());
			}
			const item = menu(root)?.querySelectorAll("button")[
				i
			] as HTMLButtonElement;
			item.focus();
			const event = new KeyboardEvent("keydown", {
				key: "Escape",
				bubbles: true,
				cancelable: true,
			});
			item.dispatchEvent(event);
			expect(event.defaultPrevented).toBe(true);
			await vi.waitFor(() => expect(menu(root)).toBeNull());
			expect(toggle(root).getAttribute("aria-expanded")).toBe("false");
			expect(document.activeElement).toBe(toggle(root));
		}
	});

	it("closes on Escape pressed on Add block and returns focus there", async () => {
		const root = await show(EDITOR);
		toggle(root).click();
		await vi.waitFor(() => expect(menu(root)).not.toBeNull());
		const first = menu(root)?.querySelector("button") as HTMLButtonElement;
		first.focus();
		expect(document.activeElement).not.toBe(toggle(root));
		toggle(root).dispatchEvent(
			new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
		);
		await vi.waitFor(() => expect(menu(root)).toBeNull());
		expect(toggle(root).getAttribute("aria-expanded")).toBe("false");
		expect(document.activeElement).toBe(toggle(root));
	});

	it("leaves Escape alone while the menu is closed", async () => {
		const root = await show(EDITOR);
		const event = new KeyboardEvent("keydown", {
			key: "Escape",
			bubbles: true,
			cancelable: true,
		});
		toggle(root).dispatchEvent(event);
		expect(event.defaultPrevented).toBe(false);
	});
});

describe("the touch hit area of a text button", () => {
	it("grows the registry's overlay to the touch height in the one touch rule", () => {
		const body = /:root\[data-touch\] \.ds-text-btn::after\s*\{([^}]*)\}/.exec(
			sheetText("registry-ui.css"),
		)?.[1];
		expect(body).toMatch(
			/inset-block:\s*calc\(\(1lh - var\(--control-height\)\) \/ 2\);/,
		);
		expect(body).toMatch(
			/inset-inline:\s*min\(0px, calc\(\(100% - var\(--control-height\)\) \/ 2\)\);/,
		);
	});
});

describe("the touch height of a switch row", () => {
	const ROW = ":root\\[data-touch\\] \\.ds-switch-field";
	const HIT = `${ROW} \\.ds-switch::after`;

	// the one rule for a selector, read from the sheet with its comments cut
	const body = (selector: string) => {
		const css = sheetText("registry-ui.css").replace(/\/\*[\s\S]*?\*\//g, "");
		const rule = new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`, "g");
		const found = [...css.matchAll(rule)].map((m) => m[1]);
		expect(found).toHaveLength(1);
		return found[0];
	};

	it("grows the row to the touch height in its touch rule", () => {
		const row = body(ROW);
		expect(row).toMatch(/min-block-size:\s*var\(--control-height\);/);
		expect(row).toMatch(
			/padding-block-start:\s*calc\(var\(--ds-spacing\) \* 3\);/,
		);
	});

	it("grows the switch's hit area to the touch height in its touch rule", () => {
		const hit = body(HIT);
		expect(hit).toMatch(
			/inset-block:\s*calc\(\(var\(--ds-switch-h\) - var\(--control-height\)\) \/ 2\);/,
		);
		expect(hit).toMatch(
			/inset-inline:\s*min\(0px, calc\(\(100% - var\(--control-height\)\) \/ 2\)\);/,
		);
	});

	it("draws the editor fixture's story block with a switch row the touch rule reaches", async () => {
		const root = await show(EDITOR, () => answer(EDITOR), {
			deviceCapabilities: { touch: true },
		});
		const story = [...root.querySelectorAll(".outline-item")].find(
			(row) =>
				row.querySelector(".outline-label")?.textContent === "Title & story",
		);
		story?.querySelector<HTMLButtonElement>(".outline-pick")?.click();
		const toggle = () =>
			root.querySelector<HTMLInputElement>('[role="switch"]');
		await vi.waitFor(() => expect(toggle()).not.toBeNull());
		const field = toggle()?.closest("label.ds-switch-field");
		expect(field?.textContent).toBe("Show date");
		expect(field?.matches(":root[data-touch] .ds-switch-field")).toBe(true);
	});
});

describe("a long summary in the outline", () => {
	it("shows the hero's whole alt text as its summary", async () => {
		const root = await show(EDITOR);
		const hero = [...root.querySelectorAll(".outline-item")].find(
			(row) =>
				row.querySelector(".outline-label")?.textContent === "Hero photo",
		);
		expect(hero?.querySelector(".outline-summary")?.textContent).toBe(
			"IMG_20241028_storm_damage_san_roque_hall.jpg",
		);
	});

	it("wraps inside the pick button so the actions stay in the row", () => {
		const editor = sheetText("campaign-editor/editor.css");
		const pick = /\.outline-pick\s*\{([^}]*flex:\s*1;[^}]*)\}/.exec(
			editor,
		)?.[1];
		expect(pick).toMatch(/min-width:\s*0;/);
		expect(pick).toMatch(/overflow-wrap:\s*anywhere;/);
	});
});
