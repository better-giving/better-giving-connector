import { afterEach, expect, test, vi } from "vitest";
import { BASE } from "./harness";

const controller = { cron: "17 3 * * *", scheduledTime: 0 };
const ctx = { waitUntil: () => {} };
const required = [
	"PUBLIC_URL",
	"TURSO_DATABASE_URL",
	"BETTER_AUTH_SECRET",
	"CONNECTION_KEY_SECRET",
];

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.resetModules();
});

// Imports the real Worker entry on a clean module graph, with every read of
// a service variable on `process.env` recorded.
async function importEntry() {
	const read: string[] = [];
	const env = new Proxy(process.env, {
		get(target, prop, receiver) {
			if (typeof prop === "string") read.push(prop);
			return Reflect.get(target, prop, receiver);
		},
	});
	vi.stubGlobal(
		"process",
		new Proxy(process, {
			get(target, prop) {
				if (prop === "env") return env;
				const value = Reflect.get(target, prop, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
		}),
	);
	vi.resetModules();
	const entry = (await import("../src/index")).default;
	return { entry, read };
}

test("the Worker entry exports fetch and scheduled and reads no process.env variable on import", async () => {
	const { entry, read } = await importEntry();

	expect(Object.keys(entry).sort()).toEqual(["fetch", "scheduled"]);
	expect(typeof entry.fetch).toBe("function");
	expect(typeof entry.scheduled).toBe("function");
	expect(read.filter((name) => required.includes(name))).toEqual([]);
});

test("a first deploy with no bindings answers 500, names every required variable in one log line, and fails the run", async () => {
	const err = vi.spyOn(console, "error").mockImplementation(() => {});
	const { entry } = await importEntry();

	const res = await entry.fetch(new Request(`${BASE}/`), {}, ctx);
	const invalid = err.mock.calls
		.map(([line]) => JSON.parse(String(line)))
		.filter((line) => line.kind === "env_invalid");
	await expect(entry.scheduled(controller, {}, ctx)).rejects.toThrow(
		"sweep failed",
	);

	expect(res.status).toBe(500);
	expect(await res.text()).toBe('{"error":"internal_error"}');
	expect(invalid).toHaveLength(1);
	expect(Object.keys(invalid[0]).sort()).toEqual(["kind", "problems"]);
	for (const name of required) {
		expect(invalid[0].problems).toContain(`${name}:`);
	}
});

test("the real entry answers the CI bundle check's call, with no bindings and no context, with the fail-closed env error", async () => {
	const err = vi.spyOn(console, "error").mockImplementation(() => {});
	const { entry } = await importEntry();

	const res = await entry.fetch(new Request(`${BASE}/docs`), {});

	expect(res.status).toBe(500);
	expect(await res.text()).toBe('{"error":"internal_error"}');
	expect(err.mock.calls.map(([line]) => JSON.parse(String(line)))).toEqual([
		{
			kind: "env_invalid",
			problems: expect.stringContaining("Invalid environment:"),
		},
		{ kind: "error", where: "app", errorName: "Error" },
	]);
});

test("the real entry hands each call's context to the worker's build", async () => {
	// a bad environment still starts a build, and that build reaches no database
	vi.spyOn(console, "error").mockImplementation(() => {});
	const { entry } = await importEntry();
	const forFetch = { waitUntil: vi.fn() };
	const forScheduled = { waitUntil: vi.fn() };

	await entry.fetch(new Request(`${BASE}/`), {}, forFetch);
	await expect(entry.scheduled(controller, {}, forScheduled)).rejects.toThrow(
		"sweep failed",
	);

	expect(forFetch.waitUntil).toHaveBeenCalledTimes(1);
	expect(forScheduled.waitUntil).toHaveBeenCalledTimes(1);
});

test("a bad value in a binding is never logged by the real entry", async () => {
	const err = vi.spyOn(console, "error").mockImplementation(() => {});
	const { entry } = await importEntry();

	const res = await entry.fetch(
		new Request(`${BASE}/`),
		{ BETTER_AUTH_SECRET: "short-secret-sentinel" },
		ctx,
	);

	expect(res.status).toBe(500);
	const logged = err.mock.calls.map(([line]) => String(line)).join("\n");
	expect(logged).toContain("BETTER_AUTH_SECRET");
	expect(logged).not.toContain("short-secret-sentinel");
});
