import { createHmac } from "node:crypto";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { createAuth } from "./auth";
import { connectRoutes } from "./connect";
import { runSweep, type SweepResult } from "./cron";
import { campaignDrafts, connections as connectionStore, type Db } from "./db";
import { deploymentClient } from "./deployment";
import type { Origin } from "./deployment/origin";
import type { Env } from "./env";
import { log } from "./log";
import { logoRoutes } from "./logo";
import { mcpRoute } from "./mcp";
import { fontRoutes } from "./pages/fonts";
import { siteHeaders, sitePage, siteRoutes } from "./site";
import { NotFoundPage } from "./site/not-found";

export type AppDeps = {
	env: Env;
	db: Db;
	fetch: typeof fetch;
	/** Where /connect sends every operator to sign in and press Allow. */
	platformOrigin: Origin;
};

export type Runtime = {
	app: Hono;
	/** The daily job: ended connections and idle drafts. */
	sweep: () => Promise<SweepResult>;
	/**
	 * Settles once better-auth's database setup, which it starts at
	 * construction without awaiting, has settled either way; a failed setup
	 * was logged and is rebuilt by the next auth call.
	 */
	settled: () => Promise<void>;
};

export function createApp(deps: AppDeps): Hono {
	return createRuntime(deps).app;
}

export function createRuntime(deps: AppDeps): Runtime {
	const connections = connectionStore(deps.db, deps.env.CONNECTION_KEY_SECRET);
	const client = deploymentClient({ fetch: deps.fetch });
	const drafts = campaignDrafts(deps.db);
	const auth = createAuth({
		db: deps.db,
		connections,
		drafts,
		env: deps.env,
		client,
	});

	const app = new Hono();
	const toAuth = (c: { req: { raw: Request } }) => auth.handler(c.req.raw);
	app.on(["GET", "POST"], "/api/auth/*", toAuth);
	app.get("/.well-known/oauth-authorization-server/api/auth", toAuth);
	app.get("/.well-known/oauth-protected-resource", toAuth);
	app.get("/.well-known/oauth-protected-resource/mcp", toAuth);
	app.route(
		"/connect",
		connectRoutes({
			auth,
			client,
			// better-auth signs its own cookies with this secret in the same
			// `value.signature` form, so the state cookie gets a key of its own.
			stateSecret: createHmac("sha256", deps.env.BETTER_AUTH_SECRET)
				.update("connect state cookie")
				.digest("base64url"),
			publicUrl: deps.env.PUBLIC_URL,
			platformOrigin: deps.platformOrigin,
		}),
	);
	// Signs the refs the cards draw logos from; the logo route fetches only a
	// URL a ref signed here names.
	const logoSecret = createHmac("sha256", deps.env.BETTER_AUTH_SECRET)
		.update("logo reference")
		.digest("base64url");
	app.route("/", logoRoutes({ secret: logoSecret, fetch: deps.fetch }));
	app.route("/", fontRoutes());
	app.route("/", siteRoutes({ challenge: deps.env.OPENAI_APPS_CHALLENGE }));
	app.route(
		"/mcp",
		mcpRoute({
			auth,
			connections,
			client,
			drafts,
			fetch: deps.fetch,
			logoSecret,
			resource: new URL("/mcp", deps.env.PUBLIC_URL),
		}),
	);
	// A browser asking for a page gets the site's 404; everything else, the
	// service's own routes included, gets JSON.
	const SERVICE_PATHS = /^\/(mcp|api|\.well-known)(\/|$)/;
	app.notFound((c) => {
		const page =
			// Hono routes a HEAD as GET but leaves c.req.method "HEAD"
			(c.req.method === "GET" || c.req.method === "HEAD") &&
			(c.req.header("accept") ?? "").includes("text/html") &&
			!SERVICE_PATHS.test(c.req.path);
		c.header("vary", "Accept");
		if (page)
			return sitePage(
				c,
				NotFoundPage({ home: new URL("/", deps.env.PUBLIC_URL).href }),
				404,
			);
		// the JSON gets no frame-ancestors, which only a page needs; a /connect
		// path keeps the CSP connect's middleware set before routing missed
		siteHeaders(c);
		return c.json({ error: "not_found" }, 404);
	});
	// The error's name only: a message can carry a key, a tool argument or SQL.
	app.onError((err, c) => {
		if (err instanceof HTTPException) return err.getResponse();
		log({ kind: "error", where: "app", errorName: err.name });
		return c.json({ error: "internal_error" }, 500);
	});
	return {
		app,
		sweep: () => runSweep({ auth, connections, client, drafts }),
		// every auth.handler call awaits that setup before it routes
		settled: () =>
			auth
				.handler(new Request(new URL("/api/auth/ok", deps.env.PUBLIC_URL)))
				.then(
					() => {},
					() => {},
				),
	};
}
