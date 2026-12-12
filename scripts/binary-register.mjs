import { register } from "node:module";

// tsx has no binary loader. A video, image or font import is the file's
// bytes, the same shape the Vite plugins in vite-plugins.ts produce.
register("./binary-hook.mjs", import.meta.url);
// `./x.tsx?widget` is the widget's HTML document and `./x.css?css` a page's
// stylesheet, as in the Worker build and tests.
register("./widget-hook.mjs", import.meta.url);
