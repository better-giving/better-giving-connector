/** @jsxImportSource hono/jsx/dom */
// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { Host, ToolOutcome } from "../host";
import { renderWidget } from "./widget";

function fakeHost(onSubscribe: (set: (o: ToolOutcome) => void) => void): Host {
	let outcome: ToolOutcome | undefined;
	return {
		toolResult: () => outcome,
		context: () => ({
			theme: undefined,
			locale: "en-US",
			displayMode: "inline",
			touch: false,
		}),
		subscribe() {
			// the result lands as the widget subscribes, announcing itself to no one
			onSubscribe((o) => {
				outcome = o;
			});
			return () => {};
		},
	} as unknown as Host;
}

describe("renderWidget", () => {
	it("shows a result that arrived between the first render and the subscription", async () => {
		const host = fakeHost((set) =>
			set({ ok: true, data: { name: "Harbor" }, text: "" }),
		);
		document.body.replaceChildren();
		const root = document.createElement("div");
		document.body.append(root);
		renderWidget(
			root,
			host,
			z.object({ name: z.string() }),
			(props) => <p class="name">{props.data.name}</p>,
			"Loading…",
		);
		await vi.waitFor(() =>
			expect(root.querySelector(".name")?.textContent).toBe("Harbor"),
		);
	});

	it("says a refusal in the site's own sentence, never its JSON", async () => {
		const host = fakeHost((set) =>
			set({
				ok: false,
				error:
					'{"code":"invalid","detail":"The title is too long."}\n\nCheck the name.',
			}),
		);
		const root = document.createElement("div");
		document.body.replaceChildren(root);
		renderWidget(root, host, z.object({}), () => <p />, "Loading…");
		await vi.waitFor(() =>
			expect(root.querySelector(".ds-state-card-body")?.textContent).toBe(
				"The title is too long.\n\nCheck the name.",
			),
		);
	});
});
