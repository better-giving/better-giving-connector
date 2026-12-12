import { createDb } from "./db";
import {
	type Bindings,
	type Context,
	type Controller,
	createWorker,
} from "./worker";

// The Cloudflare Worker (cloudflare.config.ts): `fetch` serves every route and
// `scheduled` runs the daily sweep. The Worker has no filesystem, so a file:
// database is refused and the HTTP client is the only one in the bundle.
const worker = createWorker({
	openDb: (env) =>
		createDb({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN }),
});

export default {
	fetch: (request: Request, env: Bindings, ctx?: Context) =>
		worker.fetch(request, env, ctx),
	scheduled: (controller: Controller, env: Bindings, ctx?: Context) =>
		worker.scheduled(controller, env, ctx),
};
