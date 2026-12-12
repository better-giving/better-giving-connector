import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Db } from "../src/db";
import { logoPath } from "../src/logo";
import { createWorker, type Worker } from "../src/worker";
import { BASE, env } from "./harness";
import { freshDb, seedDeadUsers } from "./support";

const bindings = {
	...env,
	TURSO_DATABASE_URL: "libsql://db.example.test",
	TURSO_AUTH_TOKEN: "test-turso-token",
};
const controller = { cron: "17 3 * * *", scheduledTime: 0 };
const ctx = { waitUntil: () => {} };

let db: Db;
let worker: Worker;

beforeEach(async () => {
	db = await freshDb();
	worker = createWorker({ openDb: () => db });
	return () => db.close();
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const loggedLines = (spy: { mock: { calls: unknown[][] } }) =>
	spy.mock.calls.map(([line]) => String(line));

// Runs `run`, then waits one macrotask so node has reported every rejection
// the run left unhandled, and returns their reasons with the run's result.
async function watchUnhandled<T>(
	run: () => Promise<T>,
): Promise<{ result: T; unhandled: unknown[] }> {
	const unhandled: unknown[] = [];
	const record = (reason: unknown) => {
		unhandled.push(reason);
	};
	process.on("unhandledRejection", record);
	try {
		const result = await run();
		await new Promise((r) => setTimeout(r, 0));
		return { result, unhandled };
	} finally {
		process.off("unhandledRejection", record);
	}
}

test("fetch serves the app from the bindings it is handed", async () => {
	const home = await worker.fetch(new Request(`${BASE}/docs`), bindings, ctx);
	const metadata = await worker.fetch(
		new Request(`${BASE}/.well-known/oauth-protected-resource`),
		bindings,
		ctx,
	);

	expect(home.status).toBe(200);
	expect(metadata.status).toBe(200);
});

// A database whose queries wait until `release` is called.
function gate(base: Db) {
	const { promise: open, resolve: release } = Promise.withResolvers<void>();
	let held = 0;
	const gated: Db = new Proxy(base, {
		get(target, prop) {
			const value = Reflect.get(target, prop, target);
			if (typeof value !== "function") return value;
			if (prop !== "execute") return value.bind(target);
			return async (...args: unknown[]) => {
				held++;
				await open;
				return value.apply(target, args);
			};
		},
	});
	return { db: gated, release, held: () => held };
}

test("the first request answers only once better-auth's database setup has settled", async () => {
	// The setup better-auth starts at construction must sit inside the build,
	// the promise the first invocation hands to waitUntil.
	const gated = gate(db);
	const cold = createWorker({ openDb: () => gated.db });
	let answered = false;

	const request = new Request(`${BASE}/docs`);
	const home = cold.fetch(request, bindings, ctx).finally(() => {
		answered = true;
	});
	await new Promise((r) => setTimeout(r, 50));

	expect(gated.held()).toBeGreaterThan(0);
	expect(answered).toBe(false);
	gated.release();
	expect((await home).status).toBe(200);
});

test("the call that starts the build hands it to waitUntil, and later calls start none", async () => {
	// A client that disconnects can cancel its invocation's pending I/O;
	// waitUntil keeps the shared build running for the calls waiting on it.
	const gated = gate(db);
	const openDb = vi.fn(() => gated.db);
	const cold = createWorker({ openDb });
	const kept: Promise<unknown>[] = [];
	const first = {
		waitUntil: (promise: Promise<unknown>) => {
			kept.push(promise);
		},
	};
	const later = { waitUntil: vi.fn() };
	const pending = Symbol("pending");

	const home = cold.fetch(new Request(`${BASE}/docs`), bindings, first);
	const during = cold.fetch(new Request(`${BASE}/docs`), bindings, later);
	expect(kept).toHaveLength(1);
	const timeout = new Promise((r) => setTimeout(r, 50, pending));
	expect(await Promise.race([Promise.all(kept), timeout])).toBe(pending);
	gated.release();
	await Promise.all(kept);
	const after = await cold.fetch(new Request(`${BASE}/docs`), bindings, later);

	expect((await home).status).toBe(200);
	expect((await during).status).toBe(200);
	expect(after.status).toBe(200);
	expect(later.waitUntil).not.toHaveBeenCalled();
	expect(openDb).toHaveBeenCalledTimes(1);
});

test("a scheduled run on a cold worker hands the build to waitUntil", async () => {
	vi.spyOn(console, "log").mockImplementation(() => {});
	const gated = gate(db);
	const cold = createWorker({ openDb: () => gated.db });
	const kept: Promise<unknown>[] = [];
	const started = {
		waitUntil: (promise: Promise<unknown>) => {
			kept.push(promise);
		},
	};
	const pending = Symbol("pending");

	const run = cold.scheduled(controller, bindings, started);
	expect(kept).toHaveLength(1);
	const timeout = new Promise((r) => setTimeout(r, 50, pending));
	expect(await Promise.race([Promise.all(kept), timeout])).toBe(pending);
	gated.release();
	await Promise.all(kept);
	await run;
});

test("a failed build hands waitUntil a promise that resolves, not the rejected build", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	const kept: Promise<unknown>[] = [];
	const recording = {
		waitUntil: (promise: Promise<unknown>) => {
			kept.push(promise);
		},
	};

	const res = await worker.fetch(new Request(`${BASE}/docs`), {}, recording);

	expect(res.status).toBe(500);
	expect(kept).toHaveLength(1);
	await expect(Promise.all(kept)).resolves.toEqual([undefined]);
});

test("fetch answers 404 JSON for an unknown API path and a 404 page for a browser", async () => {
	const json = await worker.fetch(new Request(`${BASE}/nope`), bindings, ctx);
	const page = await worker.fetch(
		new Request(`${BASE}/nope`, { headers: { accept: "text/html" } }),
		bindings,
		ctx,
	);

	expect(json.status).toBe(404);
	expect(await json.json()).toEqual({ error: "not_found" });
	expect(page.headers.get("content-type")).toContain("text/html");
});

test("a bad environment is a 500 and a failed run, logged with the variable's name and never its value", async () => {
	const err = vi.spyOn(console, "error").mockImplementation(() => {});
	const bad = { ...bindings, BETTER_AUTH_SECRET: "short-secret-sentinel" };

	const res = await worker.fetch(new Request(`${BASE}/`), bad, ctx);
	await expect(worker.scheduled(controller, bad, ctx)).rejects.toThrow(
		"sweep failed",
	);

	expect(res.status).toBe(500);
	expect(await res.json()).toEqual({ error: "internal_error" });
	const logged = err.mock.calls.map(([line]) => String(line)).join("\n");
	expect(logged).toContain("BETTER_AUTH_SECRET");
	expect(logged).not.toContain("short-secret-sentinel");
});

test("a file: database is refused in the Worker, logged by the variable's name", async () => {
	const err = vi.spyOn(console, "error").mockImplementation(() => {});

	const res = await worker.fetch(
		new Request(`${BASE}/`),
		{ ...bindings, TURSO_DATABASE_URL: "file:local.db" },
		ctx,
	);

	expect(res.status).toBe(500);
	const [invalid, failed, ...rest] = loggedLines(err).map((line) =>
		JSON.parse(line),
	);
	expect(invalid).toEqual({
		kind: "env_invalid",
		problems: expect.stringContaining("TURSO_DATABASE_URL"),
	});
	expect(failed).toEqual({ kind: "error", where: "app", errorName: "Error" });
	expect(rest).toEqual([]);
});

test("a call with no bindings and no context, as the CI bundle check makes it, is the fail-closed 500 with no unhandled rejection", async () => {
	const err = vi.spyOn(console, "error").mockImplementation(() => {});

	const { result: res, unhandled } = await watchUnhandled(() =>
		worker.fetch(new Request(`${BASE}/docs`), {}),
	);

	expect(unhandled).toEqual([]);
	expect(res.status).toBe(500);
	expect(await res.text()).toBe('{"error":"internal_error"}');
	const [invalid, failed, ...rest] = loggedLines(err).map((line) =>
		JSON.parse(line),
	);
	expect(invalid).toEqual({
		kind: "env_invalid",
		problems: expect.stringContaining("Invalid environment:"),
	});
	expect(failed).toEqual({ kind: "error", where: "app", errorName: "Error" });
	expect(rest).toEqual([]);
});

test("a context whose waitUntil throws still gets its answer, a failed build stays handled, and the next call rebuilds", async () => {
	const err = vi.spyOn(console, "error").mockImplementation(() => {});
	const refusing = {
		waitUntil: () => {
			throw new Error("waitUntil refused");
		},
	};

	const { result, unhandled } = await watchUnhandled(async () => ({
		bad: await worker.fetch(new Request(`${BASE}/docs`), {}, refusing),
		good: await worker.fetch(new Request(`${BASE}/docs`), bindings, refusing),
	}));

	expect(unhandled).toEqual([]);
	expect(result.bad.status).toBe(500);
	expect(result.good.status).toBe(200);
	expect(
		loggedLines(err)
			.map((line) => JSON.parse(line))
			.filter((line) => line.kind === "error"),
	).toEqual([{ kind: "error", where: "app", errorName: "Error" }]);
});

test("calls with no context serve the app from one build", async () => {
	const openDb = vi.fn(() => db);
	const bare = createWorker({ openDb });

	const [first, second] = await Promise.all([
		bare.fetch(new Request(`${BASE}/docs`), bindings),
		bare.fetch(new Request(`${BASE}/docs`), bindings),
	]);
	const after = await bare.fetch(new Request(`${BASE}/docs`), bindings);

	expect(first.status).toBe(200);
	expect(second.status).toBe(200);
	expect(after.status).toBe(200);
	expect(openDb).toHaveBeenCalledTimes(1);
});

test("a scheduled run drops dead users in one logged sweep", async () => {
	const out = vi.spyOn(console, "log").mockImplementation(() => {});
	await seedDeadUsers(db, 2);

	await worker.scheduled(controller, bindings, ctx);

	expect(loggedLines(out).map((line) => JSON.parse(line))).toEqual([
		{ kind: "sweep", connections: 2, drafts: 0, ms: expect.any(Number) },
	]);
});

test("the runtime built by the first good call serves every later one, whatever bindings they hold", async () => {
	const openDb = vi.fn(() => db);
	const cached = createWorker({ openDb });
	const err = vi.spyOn(console, "error").mockImplementation(() => {});

	await cached.fetch(new Request(`${BASE}/docs`), bindings, ctx);
	const later = await cached.fetch(
		new Request(`${BASE}/docs`),
		{ ...bindings, BETTER_AUTH_SECRET: "short" },
		ctx,
	);

	expect(later.status).toBe(200);
	expect(openDb).toHaveBeenCalledTimes(1);
	expect(loggedLines(err)).toEqual([]);
});

test("a database that will not open is a 500 and a failed run, and the next good call builds the app", async () => {
	const err = vi.spyOn(console, "error").mockImplementation(() => {});
	let broken = true;
	const flaky = createWorker({
		openDb: () => {
			if (broken) throw new TypeError("no such host");
			return db;
		},
	});

	const res = await flaky.fetch(new Request(`${BASE}/docs`), bindings, ctx);
	await expect(flaky.scheduled(controller, bindings, ctx)).rejects.toThrow(
		"sweep failed",
	);
	broken = false;
	const healed = await flaky.fetch(new Request(`${BASE}/docs`), bindings, ctx);

	expect(res.status).toBe(500);
	expect(await res.json()).toEqual({ error: "internal_error" });
	expect(loggedLines(err)).toEqual([
		JSON.stringify({ kind: "error", where: "app", errorName: "TypeError" }),
		JSON.stringify({ kind: "error", where: "sweep", errorName: "TypeError" }),
	]);
	expect(healed.status).toBe(200);
});

test("an app that throws on a built runtime is a 500 logged with where app and the error's name only", async () => {
	const err = vi.spyOn(console, "error").mockImplementation(() => {});
	await worker.fetch(new Request(`${BASE}/docs`), bindings, ctx);
	const request = new Request(`${BASE}/docs`);
	Object.defineProperty(request, "url", {
		get() {
			throw new RangeError("secret-detail-sentinel");
		},
	});

	const res = await worker.fetch(request, bindings, ctx);

	expect(res.status).toBe(500);
	expect(await res.json()).toEqual({ error: "internal_error" });
	expect(loggedLines(err)).toEqual([
		JSON.stringify({ kind: "error", where: "app", errorName: "RangeError" }),
	]);
});

test("the app's outbound fetch is called without the app as its receiver", async () => {
	const receivers: unknown[] = [];
	vi.stubGlobal("fetch", function (this: unknown) {
		receivers.push(this);
		return Promise.resolve(
			new Response(new Uint8Array([137, 80, 78, 71]), {
				headers: { "content-type": "image/png" },
			}),
		);
	});
	const logoSecret = createHmac("sha256", bindings.BETTER_AUTH_SECRET)
		.update("logo reference")
		.digest("base64url");
	const path = logoPath(
		logoSecret,
		"https://endow-profiles.s3.amazonaws.com/logos/a.png",
	);

	const res = await worker.fetch(new Request(`${BASE}${path}`), bindings, ctx);

	expect(res.status).toBe(200);
	expect(receivers).toEqual([undefined]);
});

test("scheduled fails the run when the sweep's database is down, and logs the sweep error", async () => {
	vi.spyOn(console, "log").mockImplementation(() => {});
	const err = vi.spyOn(console, "error").mockImplementation(() => {});
	await worker.fetch(new Request(`${BASE}/`), bindings, ctx);
	db.close();

	await expect(worker.scheduled(controller, bindings, ctx)).rejects.toThrow(
		"sweep failed",
	);

	const lines = loggedLines(err).map((line) => JSON.parse(line));
	expect(lines).toContainEqual({
		kind: "error",
		where: "sweep",
		errorName: expect.any(String),
	});
});

test("a fetch and a scheduled run arriving together on a cold worker build the app once", async () => {
	vi.spyOn(console, "log").mockImplementation(() => {});
	const openDb = vi.fn(() => db);
	const cold = createWorker({ openDb });

	const [first, second] = await Promise.all([
		cold.fetch(new Request(`${BASE}/docs`), bindings, ctx),
		cold.fetch(new Request(`${BASE}/docs`), bindings, ctx),
		cold.scheduled(controller, bindings, ctx),
	]);

	expect(first.status).toBe(200);
	expect(second.status).toBe(200);
	expect(openDb).toHaveBeenCalledTimes(1);
});
