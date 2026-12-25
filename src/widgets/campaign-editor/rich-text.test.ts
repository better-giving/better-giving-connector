import { describe, expect, it } from "vitest";
import { hasFormatting, plainText, richText } from "./rich-text";

const paragraph = (...content: object[]) => ({ type: "paragraph", content });
const text = (value: string, ...marks: object[]) => ({
	type: "text",
	text: value,
	...(marks.length > 0 && { marks }),
});
const doc = (...content: object[]) => ({ type: "doc", content });
const list = (type: string, ...items: string[]) => ({
	type,
	content: items.map((item) => ({
		type: "listItem",
		content: [paragraph(text(item))],
	})),
});

describe("rich text in the editor's boxes", () => {
	it("reads a document as paragraphs, a list's items among them", () => {
		expect(
			plainText(
				doc(
					paragraph(text("One "), text("two.", { type: "bold" })),
					list("bulletList", "A coat", "Boots"),
				),
			),
		).toBe("One two.\n\nA coat\n\nBoots");
	});

	it("writes no empty text, which the site refuses", () => {
		expect(richText("One.\n\n\n\nTwo.\n\n")).toEqual(
			doc(paragraph(text("One.")), paragraph(text("Two."))),
		);
		expect(richText("  ")).toEqual(doc({ type: "paragraph" }));
	});

	it("knows a document whose formatting a plain edit would lose", () => {
		const link = { type: "link", attrs: { href: "https://example.org" } };
		expect(hasFormatting(doc(paragraph(text("Plain"))))).toBe(false);
		expect(hasFormatting(doc(paragraph(text("Here", link))))).toBe(true);
		expect(hasFormatting(doc(list("orderedList", "One")))).toBe(true);
		expect(hasFormatting(doc(list("bulletList", "One")))).toBe(true);
	});
});
