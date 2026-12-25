// A rich-text document (Tiptap JSON) as the plain text the editor's boxes hold, and back.

type Node = {
	type?: unknown;
	text?: unknown;
	marks?: unknown;
	content?: unknown;
};
const asNode = (n: unknown): Node =>
	typeof n === "object" && n !== null ? n : {};
const childrenOf = (n: Node): unknown[] =>
	Array.isArray(n.content) ? n.content : [];

/** The document's text, paragraphs separated by a blank line. */
export function plainText(doc: unknown): string {
	const paragraphs: string[] = [];
	const walk = (raw: unknown) => {
		const children = childrenOf(asNode(raw));
		const text = children
			.map((c) => asNode(c).text)
			.filter((t) => typeof t === "string");
		if (text.length > 0) paragraphs.push(text.join(""));
		else children.forEach(walk);
	};
	walk(doc);
	return paragraphs.join("\n\n");
}

/** Plain text as a document: a paragraph between blank lines, and an empty one for no text, since the site refuses an empty text node. */
export function richText(text: string): Record<string, unknown> {
	const paragraphs = text
		.split(/\n\s*\n/)
		.map((p) => p.trim())
		.filter((p) => p !== "");
	return {
		type: "doc",
		content:
			paragraphs.length === 0
				? [{ type: "paragraph" }]
				: paragraphs.map((p) => ({
						type: "paragraph",
						content: [{ type: "text", text: p }],
					})),
	};
}

/** Whether the document holds anything plain text can't: a list, or a bold, italic or linked word. */
export function hasFormatting(doc: unknown): boolean {
	const node = asNode(doc);
	return (
		(Array.isArray(node.marks) && node.marks.length > 0) ||
		node.type === "bulletList" ||
		node.type === "orderedList" ||
		childrenOf(node).some(hasFormatting)
	);
}
