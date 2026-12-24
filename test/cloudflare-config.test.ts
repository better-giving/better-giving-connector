import { expect, test, vi } from "vitest";

// the config imports the Worker entry only for its build
vi.mock("../src/index.ts", () => ({ default: {} }));

test("the Worker can reach better.giving and refuse redirects", async () => {
	const { default: config } = (await import("../cloudflare.config")) as {
		default: unknown;
	};
	const { worker } = (typeof config === "function" ? config() : config) as {
		worker: { compatibilityFlags: string[] };
	};

	// Every site call goes through fetch: the first flag lets it pass
	// `redirect: "error"`, the second lets it reach a route on the same zone.
	expect(worker.compatibilityFlags).toEqual(
		expect.arrayContaining([
			"fetch_redirect_error",
			"global_fetch_strictly_public",
		]),
	);
});
