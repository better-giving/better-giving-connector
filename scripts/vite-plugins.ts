import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Plugin } from "vite";
import {
	buildCss,
	buildWidget,
	CSS_QUERY,
	cssEntry,
	moduleSource,
	WIDGET_QUERY,
	widgetEntry,
} from "./widget-html.mjs";

// The Worker build (vite.config.ts) and the test run (vitest.config.ts) resolve
// the same imports; `pnpm dev` and the screenshot scripts get the same three
// from the node hooks in scripts/binary-register.mjs.

const BINARY = /\.(mp4|png|woff2)$/;

/** A video, image or font import is the file bytes, as a `Uint8Array`. */
export function binaryBytes(): Plugin {
	return {
		name: "binary-bytes",
		enforce: "pre",
		load(id) {
			const path = id.split("?")[0] ?? id;
			if (!BINARY.test(path)) return null;
			const encoded = readFileSync(path).toString("base64");
			return [
				`const bin = atob(${JSON.stringify(encoded)});`,
				"const out = new Uint8Array(bin.length);",
				"for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);",
				"export default out;",
			].join("\n");
		},
	};
}

const WIDGET_PREFIX = "\0widget:";

/** `./x.tsx?widget` is the widget's HTML document, inlined as a string module. */
export function widgetHtml(): Plugin {
	return {
		name: "widget-html",
		enforce: "pre",
		resolveId(source, importer) {
			if (!source.endsWith(WIDGET_QUERY)) return null;
			const from = importer
				? dirname(importer.split("?")[0] ?? importer)
				: process.cwd();
			return WIDGET_PREFIX + widgetEntry(source, from);
		},
		async load(id) {
			if (!id.startsWith(WIDGET_PREFIX)) return null;
			const { html, inputs } = await buildWidget(
				id.slice(WIDGET_PREFIX.length),
			);
			for (const input of inputs) this.addWatchFile(input);
			return moduleSource(html);
		},
	};
}

const CSS_PREFIX = "\0css:";
const CSS_SUFFIX = ".mjs";

/** `./x.css?css` is the page's stylesheet, inlined as a string module. */
export function pageCss(): Plugin {
	return {
		name: "page-css",
		enforce: "pre",
		resolveId(source, importer) {
			if (!source.endsWith(CSS_QUERY)) return null;
			const from = importer
				? dirname(importer.split("?")[0] ?? importer)
				: process.cwd();
			// a `.css` id would reach vite's own stylesheet handling, which empties it
			return CSS_PREFIX + cssEntry(source, from) + CSS_SUFFIX;
		},
		async load(id) {
			if (!id.startsWith(CSS_PREFIX)) return null;
			const { css, inputs } = await buildCss(
				id.slice(CSS_PREFIX.length, -CSS_SUFFIX.length),
			);
			for (const input of inputs) this.addWatchFile(input);
			return moduleSource(css);
		},
	};
}
