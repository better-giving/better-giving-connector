import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createRuntime } from "../src/app";
import { runSweep, type SweepDeps } from "../src/cron";
import { campaignDrafts, type Db } from "../src/db";
import { Secret } from "../src/secret";
import { type FakeDeployment, fakeDeployment } from "./fake-deployment";
import { BASE, env, warmUp } from "./harness";
import type { Call } from "./oauth";
import { connectFlow } from "./operator";
import {
	advance,
	connectionRows,
	countRows,
	DAY,
	freshDb,
	LIVE_CONNECTION_ROWS,
	seedDeadUsers,
} from "./support";

let db: Db;
let deployment: FakeDeployment;
let call: Call;
let sweep: () => ReturnType<typeof runSweep>;

// a sweep that finds no stored connection to check
const noConnections: Pick<SweepDeps, "connections" | "client"> = {
	connections: { get: async () => null, userIds: async () => [] },
	client: {
		checkKey: async () => {
			throw new Error("no key to check");
		},
	},
};
const dropConnection = async () => {};

beforeEach(async () => {
	db = await freshDb();
	deployment = fakeDeployment();
	const runtime = createRuntime({
		env,
		db,
		fetch: deployment.fetch,
		platformOrigin: deployment.origin,
	});
	sweep = runtime.sweep;
	call = async (req) => runtime.app.request(req);
	await warmUp(call);
	return () => db.close();
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

test("the sweep drops a connection whose refresh token expired", async () => {
	await connectFlow(call, deployment, BASE).connect();
	advance(91 * DAY);

	const result = await sweep();

	expect(result).toEqual({ connections: 1, drafts: 0, failed: false });
	expect(await countRows(db, "connection")).toBe(0);
});

test("the sweep drops the campaign drafts of each connection it drops", async () => {
	await seedDeadUsers(db, 1);
	const drafts = campaignDrafts(db);
	const key = { userId: "u1", origin: deployment.origin, campaignId: "c1" };
	await drafts.put(
		{
			...key,
			baseVersion: "3",
			settings: { goal: { amount: "10.00", currency: "USD" } },
			page: null,
			pageKind: null,
		},
		null,
	);

	await sweep();

	expect(await countRows(db, "user")).toBe(0);
	expect(await drafts.get(key)).toBeNull();
});

test("the sweep sweeps again while a batch comes back full", async () => {
	await seedDeadUsers(db, 1001);

	const result = await sweep();

	expect(result).toMatchObject({ connections: 1001, drafts: 0 });
	expect(await countRows(db, "user")).toBe(0);
});

test("the sweep drops a connection whose key was revoked at better.giving, and keeps one whose key works", async () => {
	const platform = fakeDeployment({ platform: true });
	const runtime = createRuntime({
		env,
		db,
		fetch: platform.fetch,
		platformOrigin: platform.origin,
	});
	const flow = connectFlow(
		async (req) => runtime.app.request(req),
		platform,
		BASE,
	);
	const userIds = async () =>
		(await db.execute("SELECT user_id FROM connection")).rows.map(
			(row) => row.user_id,
		);
	await flow.connect();
	const [revoked] = await userIds();
	platform.refuseKeys();
	await flow.connect();
	const lines = captureLines();

	const result = await runtime.sweep();

	expect(result).toEqual({ connections: 1, drafts: 0, failed: false });
	expect(await connectionRows(db)).toEqual(LIVE_CONNECTION_ROWS);
	expect(await userIds()).not.toContain(revoked);
	expect(lines()).toMatchObject([{ kind: "sweep" }]);
});

test("the sweep keeps a connection whose site is behind a wall that answers 401", async () => {
	await connectFlow(call, deployment, BASE).connect();
	deployment.refuseKeys();
	deployment.intercept(() => new Response("", { status: 401 }));
	const lines = captureLines();

	const result = await sweep();

	expect(result).toEqual({ connections: 0, drafts: 0, failed: false });
	expect(await connectionRows(db)).toEqual(LIVE_CONNECTION_ROWS);
	expect(lines()).toContainEqual({
		kind: "error",
		where: "sweep",
		errorName: "Unreachable",
	});
});

// A batch that is always full; the call cap turns a missing budget check into
// a failure instead of a hang.
function fullBatches(stepMs: number) {
	let now = 0;
	let calls = 0;
	const deps = {
		...noConnections,
		auth: {
			dropConnection,
			sweep: async () => {
				if (++calls > 10) throw new Error("sweep never stopped");
				now += stepMs;
				return { connections: 1, more: true };
			},
		},
		drafts: { deleteIdleSince: async () => 0 },
		clock: () => now,
	};
	return { deps, calls: () => calls };
}

test("the sweep stops repeating once 50 s have passed, leaving the rest for tomorrow", async () => {
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
	// each batch is full and takes 30 s
	const { deps, calls } = fullBatches(30_000);

	const result = await runSweep(deps);

	expect(calls()).toBe(2);
	expect(result).toEqual({ connections: 2, drafts: 0, failed: false });
});

test.each([
	["just short of the budget", 49_999, 2],
	["exactly the budget", 50_000, 1],
])(
	"the sweep starts a second batch only when the first lands inside the budget (%s)",
	async (_label, stepMs, batches) => {
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
		// the first batch ends at `stepMs`; a second one, if it runs, ends far past the budget
		let now = 0;
		let calls = 0;

		await runSweep({
			...noConnections,
			auth: {
				dropConnection,
				sweep: async () => {
					if (++calls > 10) throw new Error("sweep never stopped");
					now = calls === 1 ? stepMs : 1_000_000;
					return { connections: 1, more: true };
				},
			},
			drafts: { deleteIdleSince: async () => 0 },
			clock: () => now,
		});

		expect(calls).toBe(batches);
	},
);

test("the sweep checks five keys at a time and starts no more once 50 s have passed", async () => {
	vi.spyOn(console, "log").mockImplementation(() => {});
	let now = 0;
	let checked = 0;
	let inFlight = 0;
	let peak = 0;

	await runSweep({
		auth: {
			dropConnection,
			sweep: async () => ({ connections: 0, more: false }),
		},
		connections: {
			userIds: async () => Array.from({ length: 30 }, (_, i) => `u${i}`),
			get: async (userId) => ({
				userId,
				origin: deployment.origin,
				orgName: "Riverside Food Bank",
				actions: null,
				key: new Secret("key"),
				createdAt: new Date(),
			}),
		},
		client: {
			checkKey: async () => {
				checked++;
				peak = Math.max(peak, ++inFlight);
				await new Promise((resolve) => setImmediate(resolve));
				inFlight--;
				now += 5_000; // 25 s a batch
			},
		},
		drafts: { deleteIdleSince: async () => 0 },
		clock: () => now,
	});

	expect(peak).toBe(5);
	expect(checked).toBe(10);
});

test("the sweep writes one log line, its counts and duration only", async () => {
	await seedDeadUsers(db, 2);
	const out = vi.spyOn(console, "log").mockImplementation(() => {});
	const err = vi.spyOn(console, "error").mockImplementation(() => {});

	await sweep();

	const lines = [...out.mock.calls, ...err.mock.calls].map(([line]) => line);
	expect(lines).toHaveLength(1);
	expect(JSON.parse(lines[0])).toStrictEqual({
		kind: "sweep",
		connections: 2,
		drafts: 0,
		ms: expect.any(Number),
	});
});

// Every console line of the run, parsed, stdout's first.
function captureLines() {
	const out = vi.spyOn(console, "log").mockImplementation(() => {});
	const err = vi.spyOn(console, "error").mockImplementation(() => {});
	return () =>
		[...out.mock.calls, ...err.mock.calls].map(([line]) =>
			JSON.parse(String(line)),
		);
}

test("the sweep whose auth sweep throws still drops idle drafts, logs both, and is failed", async () => {
	const lines = captureLines();
	let draftsSwept = false;

	const result = await runSweep({
		...noConnections,
		auth: {
			dropConnection,
			sweep: async () => {
				throw new TypeError("store down: secret-1d9e");
			},
		},
		drafts: {
			deleteIdleSince: async () => {
				draftsSwept = true;
				return 2;
			},
		},
	});

	expect(draftsSwept).toBe(true);
	expect(result).toEqual({ connections: 0, drafts: 2, failed: true });
	expect(lines()).toStrictEqual([
		{ kind: "sweep", connections: 0, drafts: 2, ms: expect.any(Number) },
		{ kind: "error", where: "sweep", errorName: "TypeError" },
	]);
});

test("the sweep whose draft sweep throws still logs the connections it dropped, and is failed", async () => {
	const lines = captureLines();

	const result = await runSweep({
		...noConnections,
		auth: {
			dropConnection,
			sweep: async () => ({ connections: 3, more: false }),
		},
		drafts: {
			deleteIdleSince: async () => {
				throw new TypeError("store down: secret-1d9e");
			},
		},
	});

	expect(result).toEqual({ connections: 3, drafts: 0, failed: true });
	expect(lines()).toStrictEqual([
		{ kind: "sweep", connections: 3, drafts: 0, ms: expect.any(Number) },
		{ kind: "error", where: "sweep", errorName: "TypeError" },
	]);
});

test("the sweep whose database is down is failed, logged by error name only", async () => {
	const lines = captureLines();
	db.close();

	const result = await sweep();

	expect(result.failed).toBe(true);
	expect(lines()).toStrictEqual([
		{ kind: "sweep", connections: 0, drafts: 0, ms: expect.any(Number) },
		// one line per step: dead users, idle drafts, revoked keys
		...Array(3).fill({
			kind: "error",
			where: "sweep",
			errorName: expect.stringMatching(/^\w+$/),
		}),
	]);
});

test("the sweep drops drafts untouched for 30 days and keeps newer ones", async () => {
	const drafts = campaignDrafts(db);
	const key = (campaignId: string) => ({
		userId: "u1",
		origin: deployment.origin,
		campaignId,
	});
	const draft = (campaignId: string) => ({
		...key(campaignId),
		baseVersion: "3",
		settings: { goal: { amount: "10.00", currency: "USD" } },
		page: null,
		pageKind: null,
	});
	// at sweep time "outside" has idled 30 days and a second, "inside" 30 days
	// less a second
	await drafts.put(draft("outside"), null);
	advance(2_000);
	await drafts.put(draft("inside"), null);
	advance(30 * DAY - 1_000);

	const result = await sweep();

	expect(result).toMatchObject({ drafts: 1 });
	expect(await drafts.get(key("outside"))).toBeNull();
	expect(await drafts.get(key("inside"))).not.toBeNull();
});
