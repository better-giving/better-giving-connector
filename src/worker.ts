import { createRuntime, type Runtime } from "./app";
import type { Db } from "./db";
import { PLATFORM_ORIGIN } from "./deployment/origin";
import { type Env, parseEnv } from "./env";
import { log } from "./log";

/** The slice of the Workers `scheduled` controller this service reads. */
export type Controller = { cron: string; scheduledTime: number };

/** The slice of the Workers execution context this service reads. */
export type Context = { waitUntil: (promise: Promise<unknown>) => void };

export type Bindings = Record<string, string | undefined>;

export type WorkerDeps = {
	openDb: (env: Env) => Db;
};

export type Worker = {
	fetch: (
		request: Request,
		bindings: Bindings,
		ctx?: Context,
	) => Promise<Response>;
	scheduled: (
		controller: Controller,
		bindings: Bindings,
		ctx?: Context,
	) => Promise<void>;
};

/**
 * The Worker's two entry points. Bindings arrive as the handler's `env`
 * argument; the first call that holds good ones builds the app, which then
 * serves the rest of the isolate's life. Every call made while the build runs
 * waits on that one build, and the call that starts it hands it to its
 * context's `waitUntil` when it has one, so a client that disconnects mid-build
 * does not cancel it for the calls still waiting. That guard is bounded: for a
 * request, `waitUntil` holds the build at most 30 seconds after the response is
 * sent or the client disconnects. A call with no context, or one whose
 * `waitUntil` throws, still builds and answers; its build only loses that
 * guard. A failed build is forgotten, so a later call starts a new one.
 * A bad environment builds nothing: each call logs an `env_invalid` line
 * naming every bad variable, never a value, then a request gets a 500 and a
 * scheduled run fails, each logging the error's name.
 */
export function createWorker(deps: WorkerDeps): Worker {
	const build = async (bindings: Bindings): Promise<Runtime> => {
		let env: Env;
		try {
			env = parseEnv({ ...bindings }, { allowFileUrl: false });
		} catch (err) {
			if (err instanceof Error) {
				log({ kind: "env_invalid", problems: err.message });
			}
			throw err;
		}
		const built = createRuntime({
			env,
			db: deps.openDb(env),
			// a bare `fetch` loses its receiver in the Workers runtime
			fetch: (input, init) => fetch(input, init),
			platformOrigin: PLATFORM_ORIGIN,
		});
		// Every auth call waits on the database setup better-auth starts at
		// construction; awaiting it here keeps that setup inside the build, the
		// promise the starting call hands to waitUntil.
		await built.settled();
		return built;
	};
	let runtime: Promise<Runtime> | undefined;
	const load = (bindings: Bindings, ctx?: Context): Promise<Runtime> => {
		if (runtime) return runtime;
		const started = build(bindings).catch((err: unknown) => {
			runtime = undefined;
			throw err;
		});
		runtime = started;
		// never rejects: a failed build is logged by name where it is awaited.
		// Attached before ctx is read, so the build's rejection is handled even
		// when ctx is missing or its waitUntil throws.
		const kept = started.catch(() => undefined);
		if (typeof ctx?.waitUntil === "function") {
			try {
				ctx.waitUntil(kept);
			} catch {
				// the build still runs and this call still awaits it
			}
		}
		return started;
	};
	return {
		async fetch(request, bindings, ctx) {
			try {
				return await (await load(bindings, ctx)).app.fetch(request);
			} catch (err) {
				log({
					kind: "error",
					where: "app",
					errorName: err instanceof Error ? err.name : "unknown",
				});
				return Response.json({ error: "internal_error" }, { status: 500 });
			}
		},
		async scheduled(_controller, bindings, ctx) {
			let result: Awaited<ReturnType<Runtime["sweep"]>>;
			try {
				result = await (await load(bindings, ctx)).sweep();
			} catch (err) {
				// the environment would not parse, or the database would not open
				log({
					kind: "error",
					where: "sweep",
					errorName: err instanceof Error ? err.name : "unknown",
				});
				throw new Error("sweep failed");
			}
			// runSweep has logged what failed; this marks the run failed
			if (result.failed) throw new Error("sweep failed");
		},
	};
}
