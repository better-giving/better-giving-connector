import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(() => ({
	worker: {
		name: "better-giving-connector",
		entrypoint,
		compatibilityDate: "2026-12-10",
		// fetch_redirect_error: without it, `redirect: "error"` throws before the
		// request is sent (deployment exchange, photo download).
		// global_fetch_strictly_public: better.giving is a route on this Worker's
		// own zone; without it, fetch skips that route's Worker.
		compatibilityFlags: [
			"nodejs_compat",
			"fetch_redirect_error",
			"global_fetch_strictly_public",
		],
		observability: { enabled: true },
		previewUrls: true,
		triggers: [triggers.scheduled({ schedule: "17 3 * * *" })],
		// Values are set outside this file, never in it: names in .env.example.
		env: {
			PUBLIC_URL: bindings.secret(),
			TURSO_DATABASE_URL: bindings.secret(),
			TURSO_AUTH_TOKEN: bindings.secret(),
			BETTER_AUTH_SECRET: bindings.secret(),
			CONNECTION_KEY_SECRET: bindings.secret(),
			// OpenAI domain verification; leave unset until OpenAI issues a token
			OPENAI_APPS_CHALLENGE: bindings.secret(),
		},
	},
}));
