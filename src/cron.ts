import type { AuthFacade } from "./auth";
import type { CampaignDrafts } from "./db";
import { log } from "./log";

// Wall clock: past it a run starts no new batch, and what's left waits for the
// next day's run. The CPU time a run may spend is set by the Workers plan.
const SWEEP_BUDGET_MS = 50_000;

/** A draft of a live campaign untouched this long is dropped. */
export const DRAFT_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

export type SweepDeps = {
	auth: Pick<AuthFacade, "sweep">;
	drafts: Pick<CampaignDrafts, "deleteIdleSince">;
	/** Milliseconds from any fixed start; `performance.now` unless given. */
	clock?: () => number;
};

export type SweepResult = {
	connections: number;
	drafts: number;
	/** True when a step threw; the other step still ran. */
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
	log({
		kind: "sweep",
		connections,
		drafts,
		ms: Math.round(clock() - started),
	});
	for (const error of failures) {
		log({
			kind: "error",
			where: "sweep",
			errorName: error instanceof Error ? error.name : "unknown",
		});
	}
	return { connections, drafts, failed: failures.length > 0 };
}
