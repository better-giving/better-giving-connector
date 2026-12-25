/** @jsxImportSource hono/jsx/dom */
// @vitest-environment happy-dom
import type {
	AppBridge,
	McpUiHostContext,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	CONTENT_EDITOR,
	EDITOR,
	RESULTS_LIVE,
} from "../../../test/widget-host/fixtures";
import { CampaignEditorData } from "../model";
import { flush, startHost } from "../test-dom";
import { renderWidget } from "../ui/widget";
import { CampaignEditor } from "./editor";

type Call = { name: string; args: Record<string, unknown> };
type Answer = Awaited<ReturnType<NonNullable<AppBridge["oncalltool"]>>>;

const calls: Call[] = [];
beforeEach(() => {
	calls.length = 0;
});

const LIVE: CampaignEditorData = {
	...EDITOR,
	campaign: { ...EDITOR.campaign, status: "published" },
	publishPicksFund: undefined,
};
/** A draft on a site whose publish takes no fund, so the editor can publish it. */
const DRAFT: CampaignEditorData = {
	...CONTENT_EDITOR,
	campaign: { ...CONTENT_EDITOR.campaign, status: "draft", url: null },
};

const answer = (data: Record<string, unknown>): Answer => ({
	content: [{ type: "text", text: "ok" }],
	structuredContent: data,
});

async function show(
	data: CampaignEditorData,
	respond: (call: Call) => Answer | Promise<Answer> = () => answer(data),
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

const firstField = (root: HTMLElement) => {
	const field = root.querySelector<HTMLInputElement>(
		".editor-fields input, .editor-fields textarea",
	);
	if (!field) throw new Error("no field");
	return field;
};

async function editField(root: HTMLElement, value = "Changed") {
	const field = firstField(root);
	field.value = value;
	field.dispatchEvent(new Event("input", { bubbles: true }));
	await flush();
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

	it("saves with the revision it was opened with, then with the version and revision the save before returned", async () => {
		const root = await show(PENDING, () =>
			answer({
				...PENDING,
				campaign: { ...PENDING.campaign, version: "15" },
				draftRevision: 4,
			}),
		);

		await saveAnEdit(root);
		await vi.waitFor(() => expect(status(root)).toBe("Saved as a draft."));
		expect(saves()[0]?.args).toMatchObject({
			expectedVersion: "14",
			draftRevision: 3,
		});

		await saveAnEdit(root);
		await vi.waitFor(() => expect(saves()).toHaveLength(2));
		expect(saves()[1]?.args).toMatchObject({
			expectedVersion: "15",
			draftRevision: 4,
		});
	});

	it("discards with the current revision", async () => {
		const root = await show(PENDING, ({ name }) =>
			answer(
				name === "app_save_campaign_edit"
					? { ...PENDING, draftRevision: 4 }
					: { ...PENDING, pendingDraft: false, draftRevision: null },
			),
		);
		await saveAnEdit(root);
		await vi.waitFor(() => expect(status(root)).toBe("Saved as a draft."));

		await clickButton(root, "Discard draft edits");

		await vi.waitFor(() => expect(status(root)).toBe("Draft edits discarded."));
		const discard = calls.find((c) => c.name === "app_discard_campaign_draft");
		expect(discard?.args).toEqual({
			id: PENDING.campaign.id,
			draftRevision: 4,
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
		expect(firstField(root).value).toBe("Changed");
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
		expect(firstField(root).value).toBe("Changed");
	});

	it("puts the live page back after a discard, whatever was typed meanwhile", async () => {
		const release: (() => void)[] = [];
		const live: CampaignEditorData = {
			...PENDING,
			pendingDraft: false,
			draftRevision: null,
			page: {
				pageKind: "blocks",
				blocks: [{ type: "title", text: "Live title" }],
			},
		};
		const root = await show(
			PENDING,
			() => new Promise((done) => release.push(() => done(answer(live)))),
		);
		await clickButton(root, "Discard draft edits");
		await vi.waitFor(() => expect(release).toHaveLength(1));

		await editField(root, "Typed meanwhile");
		release[0]?.();

		await vi.waitFor(() => expect(status(root)).toBe("Draft edits discarded."));
		await flush();
		expect(firstField(root).value).toBe("Live title");
		expect(root.querySelector(".editor-saved")?.textContent).toBe("Saved");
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

describe("campaign editor tier amounts", () => {
	async function openAmounts(root: HTMLElement) {
		return vi.waitFor(() => {
			const fields = [
				...root.querySelectorAll<HTMLInputElement>(
					'input[inputmode="decimal"]',
				),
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

	it("saves a dollar amount in cents", async () => {
		const root = await show({ ...EDITOR, page: CONTENT_EDITOR.page });
		const [first] = await openAmounts(root);

		type(first, "12.34");
		await clickButton(root, "Save");

		await vi.waitFor(() => expect(saves()).toHaveLength(1));
		expect(saves()[0]?.args.page).toMatchObject({
			content: { tiers: [{ amountMinor: 1234 }, { amountMinor: 5000 }] },
		});
	});

	const describedBy = (field: HTMLInputElement | undefined) =>
		document.getElementById(field?.getAttribute("aria-describedby") ?? "")
			?.textContent;
	const saveIsOff = (root: HTMLElement) =>
		[...root.querySelectorAll("button")].find((b) => b.textContent === "Save")
			?.disabled;

	it.each(["", "0", "-5", "12.345", "5000,50", "ten"])(
		"holds Save on %j, which is no amount, and says why beside it",
		async (value) => {
			const root = await show(CONTENT_EDITOR);
			await editField(root);
			await vi.waitFor(() => expect(saveIsOff(root)).toBe(false));
			const [first] = await openAmounts(root);

			type(first, value);
			await flush();

			expect(saveIsOff(root)).toBe(true);
			expect(first?.value).toBe(value);
			expect(first?.getAttribute("aria-invalid")).toBe("true");
			expect(describedBy(first)).toBe(
				"Enter an amount above zero, with at most 2 decimals, such as 25 or 12.50.",
			);

			type(first, "1,250.5");
			await clickButton(root, "Save");
			await vi.waitFor(() => expect(saves()).toHaveLength(1));
			expect(saves()[0]?.args.page).toMatchObject({
				content: { tiers: [{ amountMinor: 125050 }, { amountMinor: 5000 }] },
			});
		},
	);

	it.each(["12.0", "$12"])(
		"leaves a half-typed %j as typed, so the rest can follow",
		async (value) => {
			const root = await show(CONTENT_EDITOR);
			const [first] = await openAmounts(root);

			type(first, value);
			// Save turning on shows the field has been drawn again
			await vi.waitFor(() => expect(saveIsOff(root)).toBe(false));

			expect(first?.value).toBe(value);
		},
	);

	it("saves a whole yen amount but holds a fractional one", async () => {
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

		type(first, "1.5");
		await flush();
		type(second, "7");
		await flush();
		expect(saveIsOff(root)).toBe(true);
		expect(describedBy(first)).toBe("Enter a whole amount above zero.");
		type(first, "2500");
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

describe("the campaign editor's Publish", () => {
	const ASK_TO_PUBLISH =
		"Save your edits, then ask in the chat to publish. The first publish sets where the gifts go.";

	it("isn't there where publishing picks the fund, and the editor says where to publish", async () => {
		const root = await show(EDITOR);

		expect(buttons(root)).toContain("Save");
		expect(buttons(root)).not.toContain("Publish");
		expect(root.textContent).toContain(ASK_TO_PUBLISH);

		const other = await show(DRAFT);
		expect(buttons(other)).toContain("Publish");
		expect(other.textContent).not.toContain("where the gifts go");
	});

	it("goes away when a save finds the campaign is now a draft whose publish picks the fund", async () => {
		const root = await show({ ...LIVE, draftsLiveEdits: true }, () =>
			answer(EDITOR),
		);
		expect(buttons(root)).toContain("Publish changes");

		await saveAnEdit(root);

		await vi.waitFor(() => expect(root.textContent).toContain(ASK_TO_PUBLISH));
		expect(buttons(root).filter((b) => b?.startsWith("Publish"))).toEqual([]);
	});

	it("publishes without sending where the gifts go, which the editor never asks", async () => {
		const root = await show(DRAFT, ({ name }) =>
			answer(name === "app_publish_campaign" ? RESULTS_LIVE : DRAFT),
		);

		await clickButton(root, "Publish");

		await vi.waitFor(() => expect(status(root)).toBe("Published."));
		expect(calls[0]).toEqual({
			name: "app_publish_campaign",
			args: { id: DRAFT.campaign.id },
		});
	});

	it("saves unsaved edits first", async () => {
		const root = await show(DRAFT);

		await editField(root);
		await clickButton(root, "Publish");

		await vi.waitFor(() =>
			expect(calls.map((c) => c.name).slice(0, 2)).toEqual([
				"app_save_campaign_edit",
				"app_publish_campaign",
			]),
		);
	});

	it("publishes nothing when that save is refused", async () => {
		const root = await show(DRAFT, () => ({
			isError: true,
			content: [{ type: "text", text: "Nope" }],
		}));

		await editField(root);
		await clickButton(root, "Publish");

		await vi.waitFor(() =>
			expect(root.querySelector(".error-line")?.textContent).toBe("Nope"),
		);
		expect(calls.map((c) => c.name)).toEqual(["app_save_campaign_edit"]);
	});
});

describe("after Publish, the editor", () => {
	it("shows the campaign live", async () => {
		const published = { ...DRAFT.campaign, status: "published" as const };
		const root = await show(DRAFT, ({ name }) =>
			answer(
				name === "app_publish_campaign"
					? RESULTS_LIVE
					: { ...DRAFT, campaign: published },
			),
		);
		expect(root.querySelector(".ds-badge")?.textContent).toBe("Draft");

		await clickButton(root, "Publish");

		await vi.waitFor(() =>
			expect(root.querySelector(".ds-badge")?.textContent).toBe("Live"),
		);
		expect(buttons(root)).not.toContain("Publish");
	});

	it("says why a publish was refused in part, and can still save and publish what is left", async () => {
		const pending: CampaignEditorData = {
			...LIVE,
			draftsLiveEdits: true,
			pendingDraft: true,
			draftRevision: 3,
		};
		// the part that went live moved the campaign's version and its draft's revision
		const left: CampaignEditorData = {
			...pending,
			campaign: { ...pending.campaign, version: "15" },
			draftRevision: 4,
		};
		const why = "The settings edits are live now, but the page edits aren't.";
		const root = await show(pending, ({ name }) =>
			name === "app_publish_campaign"
				? { isError: true, content: [{ type: "text", text: why }] }
				: answer(left),
		);

		await clickButton(root, "Publish changes");
		await vi.waitFor(() =>
			expect(root.querySelector(".error-line")?.textContent).toBe(why),
		);
		expect(status(root)).toBe("");
		await clickButton(root, "Publish changes");
		await vi.waitFor(() =>
			expect(
				calls.filter((c) => c.name === "app_publish_campaign"),
			).toHaveLength(2),
		);
		await saveAnEdit(root);

		await vi.waitFor(() => expect(saves()).toHaveLength(1));
		expect(saves()[0]?.args).toMatchObject({
			expectedVersion: "15",
			draftRevision: 4,
		});
	});

	it("still announces the publish when the campaign can't be read again", async () => {
		const root = await show(DRAFT, ({ name }) =>
			name === "app_publish_campaign"
				? answer(RESULTS_LIVE)
				: { isError: true, content: [{ type: "text", text: "Nope" }] },
		);

		await clickButton(root, "Publish");

		await vi.waitFor(() => expect(status(root)).toBe("Published."));
	});

	it("announces nothing as published when the publish is refused and the campaign can't be read again", async () => {
		const why = "The site didn't answer.";
		const root = await show(DRAFT, () => ({
			isError: true,
			content: [{ type: "text", text: why }],
		}));

		await clickButton(root, "Publish");

		await vi.waitFor(() =>
			expect(root.querySelector(".error-line")?.textContent).toBe(why),
		);
		expect(status(root)).toBe("");
	});
});

describe("text typed while a save runs", () => {
	it.each(["Save", "Publish"])(
		"stays in its field, still unsaved, after %s",
		async (label) => {
			const release: (() => void)[] = [];
			const root = await show(DRAFT, ({ name }) =>
				name === "app_save_campaign_edit"
					? new Promise((done) => release.push(() => done(answer(DRAFT))))
					: answer(name === "app_publish_campaign" ? RESULTS_LIVE : DRAFT),
			);
			await editField(root);
			await clickButton(root, label);
			await vi.waitFor(() => expect(release).toHaveLength(1));

			await editField(root, "Changed again");
			release[0]?.();

			await vi.waitFor(() =>
				expect(status(root)).toBe(label === "Save" ? "Saved." : "Published."),
			);
			await flush();
			expect(firstField(root).value).toBe("Changed again");
			expect(root.querySelector(".editor-saved")?.textContent).toBe(
				"Unsaved changes",
			);
		},
	);
});

describe("a Standalone edit undone again", () => {
	const HEADING =
		CONTENT_EDITOR.page.pageKind === "content"
			? (CONTENT_EDITOR.page.content.heading ?? "")
			: "";

	it("is saved again when the save before it held the edit", async () => {
		const release: (() => void)[] = [];
		const root = await show(
			CONTENT_EDITOR,
			() =>
				new Promise((done) => release.push(() => done(answer(CONTENT_EDITOR)))),
		);
		await saveAnEdit(root);
		await vi.waitFor(() => expect(release).toHaveLength(1));
		await editField(root, HEADING);
		release[0]?.();

		await clickButton(root, "Save");

		await vi.waitFor(() => expect(saves()).toHaveLength(2));
		expect(saves()[1]?.args.page).toEqual({
			pageKind: "content",
			content: { heading: HEADING },
		});
	});
});

describe("the editor's buttons while a call runs", () => {
	const PENDING = { ...LIVE, draftsLiveEdits: true, pendingDraft: true };
	const enabled = (root: HTMLElement) =>
		["Save", "Publish changes", "Discard draft edits"].filter(
			(label) =>
				[...root.querySelectorAll("button")].find(
					(b) => b.textContent === label,
				)?.disabled === false,
		);

	it("are all off, so a second press can't send the same version twice", async () => {
		const root = await show(PENDING, () => new Promise(() => {}));

		await saveAnEdit(root);

		await vi.waitFor(() => expect(saves()).toHaveLength(1));
		expect(enabled(root)).toEqual([]);
	});

	it("stay off after a publish until the editor has read the result", async () => {
		const root = await show(PENDING, ({ name }) =>
			name === "app_get_campaign_editor"
				? new Promise(() => {})
				: answer(RESULTS_LIVE),
		);

		await clickButton(root, "Publish changes");
		await vi.waitFor(() =>
			expect(calls.at(-1)?.name).toBe("app_get_campaign_editor"),
		);
		await editField(root);

		expect(enabled(root)).toEqual([]);
	});
});
