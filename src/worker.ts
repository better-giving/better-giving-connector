import { createRuntime, type Runtime } from "./app";
import type { Db } from "./db";
import { PLATFORM_ORIGIN } from "./deployment/origin";
import { type Env, parseEnv } from "./env";
import { log } from "./log";

/** The slice of the Workers `scheduled` controller this service reads. */
export type Controller = { cron: string; scheduledTime: number };

export type Bindings = Record<string, string | undefined>;

export type WorkerDeps = {
	openDb: (env: Env) => Db;
};

export type Worker = {
	fetch: (request: Request, bindings: Bindings) => Promise<Response>;
	scheduled: (controller: Controller, bindings: Bindings) => Promise<void>;
};

/**
 * The Worker's two entry points. Bindings arrive as the handler's `env`
 * argument; the first call that holds good ones builds the app, which then
 * serves the rest of the isolate's life. A bad environment builds nothing: each
 * call logs an `env_invalid` line naming every bad variable, never a value,
 * then a request gets a 500 and a scheduled run fails, each logging the
 * error's name.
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
		// An invocation that ends can cancel I/O it left running, and every
		// later auth call would wait on that setup forever: the invocation that
		// builds the runtime waits it out.
		await built.settled();
		return built;
	};
	let runtime: Promise<Runtime> | undefined;
	const load = (bindings: Bindings): Promise<Runtime> => {
		runtime ??= build(bindings).catch((err: unknown) => {
			runtime = undefined;
			throw err;
		});
		return runtime;
	};
	return {
		async fetch(request, bindings) {
			try {
				return await (await load(bindings)).app.fetch(request);
			} catch (err) {
				log({
					kind: "error",
					where: "app",
					errorName: err instanceof Error ? err.name : "unknown",
				});
				return Response.json({ error: "internal_error" }, { status: 500 });
			}
		},
		async scheduled(_controller, bindings) {
			let result: Awaited<ReturnType<Runtime["sweep"]>>;
			try {
				result = await (await load(bindings)).sweep();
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
