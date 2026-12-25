import type { AuthFacade } from "./auth";
import type { CampaignDrafts, Connections } from "./db";
import { type DeploymentClient, KeyRefused } from "./deployment";
import { log } from "./log";

// Wall clock: past it a run starts no new batch, and what's left waits for the
// next day's run.
const SWEEP_BUDGET_MS = 50_000;

// Under the six requests a Worker can have waiting at once, which the row
// reads share.
const KEY_CHECKS_AT_ONCE = 5;

/** A draft of a live campaign untouched this long is dropped. */
export const DRAFT_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

export type SweepDeps = {
	auth: Pick<AuthFacade, "sweep" | "dropConnection">;
	connections: Pick<Connections, "get" | "userIds">;
	client: Pick<DeploymentClient, "checkKey">;
	drafts: Pick<CampaignDrafts, "deleteIdleSince">;
	/** Milliseconds from any fixed start; `performance.now` unless given. */
	clock?: () => number;
};

export type SweepResult = {
	connections: number;
	drafts: number;
	/** True when a step threw; the other steps still ran. */
	failed: boolean;
};

/** The daily job the Worker's `scheduled` handler runs. */
export async function runSweep(deps: SweepDeps): Promise<SweepResult> {
	const clock = deps.clock ?? (() => performance.now());
	const started = clock();
	const failures: unknown[] = [];
	let connections = 0;
	try {
		let more: boolean;
		do {
			const batch = await deps.auth.sweep();
			connections += batch.connections;
			more = batch.more;
		} while (more && clock() - started < SWEEP_BUDGET_MS);
	} catch (error) {
		failures.push(error);
	}
	let drafts = 0;
	try {
		drafts = await deps.drafts.deleteIdleSince(
			new Date(Date.now() - DRAFT_IDLE_MS),
		);
	} catch (error) {
		failures.push(error);
	}
	try {
		connections += await dropRevoked(
			deps,
			() => clock() - started < SWEEP_BUDGET_MS,
		);
	} catch (error) {
		failures.push(error);
	}
	log({
		kind: "sweep",
		connections,
		drafts,
		ms: Math.round(clock() - started),
	});
	for (const error of failures) logFailure(error);
	return { connections, drafts, failed: failures.length > 0 };
}

const logFailure = (error: unknown) =>
	log({
		kind: "error",
		where: "sweep",
		errorName: error instanceof Error ? error.name : "unknown",
	});

// A revoked key shows only when it is used, and a connection its chat app has
// left is never used, so each key is tried once a day. Only the site's own
// refusal drops the connection; any other failure keeps it.
async function dropRevoked(
	{ auth, connections, client }: SweepDeps,
	inTime: () => boolean,
): Promise<number> {
	let dropped = 0;
	const check = async (userId: string) => {
		const connection = await connections.get(userId);
		if (!connection) return;
		try {
			await client.checkKey(connection);
		} catch (error) {
			if (!(error instanceof KeyRefused)) throw error;
			await auth.dropConnection(userId);
			dropped++;
		}
	};
	const userIds = await connections.userIds();
	while (userIds.length > 0 && inTime()) {
		const batch = userIds.splice(0, KEY_CHECKS_AT_ONCE);
		await Promise.all(batch.map((id) => check(id).catch(logFailure)));
	}
	return dropped;
}
