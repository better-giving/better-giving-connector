import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { binaryBytes, pageCss, widgetHtml } from "./scripts/vite-plugins.ts";

export default defineConfig({
	plugins: [binaryBytes(), widgetHtml(), pageCss(), cloudflare()],
});
