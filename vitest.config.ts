import { defineConfig } from "vitest/config";
import { binaryBytes, pageCss, widgetHtml } from "./scripts/vite-plugins";

export default defineConfig({
	plugins: [binaryBytes(), widgetHtml(), pageCss()],
	test: {
		include: ["src/**/*.test.{ts,tsx}", "test/**/*.test.{ts,tsx}"],
	},
});
