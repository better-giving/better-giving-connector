import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

// Runs in a fresh node where the native `libsql` module can't load, as on a
// host whose bundle left it out. The hook records every specifier resolved
// while index.ts loads: its import graph must not ask for local.ts or the
// native client. local.ts is then imported on purpose, and must fail with the
// hook's own error, so a local.ts that merely breaks can't pass for a blocked one.
const PROBE = `
import { registerHooks } from "node:module";
const resolved = [];
registerHooks({
	resolve(specifier, context, next) {
		resolved.push(specifier);
		if (specifier === "libsql") throw new Error("native libsql unavailable");
		return next(specifier, context);
	},
});
const { createDb } = await import(process.env.DB_MODULE);
const reachedByIndex = resolved.splice(0);
const attempt = (open, url) => {
	try {
		open({ url, authToken: "t" }).close();
		return "ok";
	} catch (error) {
		return error.message;
	}
};
const localImport = await import(process.env.LOCAL_DB_MODULE).then(
	() => "imported",
	(error) => error.message,
);
process.stdout.write(JSON.stringify({
	remote: attempt(createDb, "libsql://db.example.turso.io"),
	reachedByIndex,
	localImport,
}));
`;

test("createDb opens a libsql: database although the native module can't load; index.ts never reaches local.ts or the native client", () => {
	const run = spawnSync(
		process.execPath,
		["--import", "tsx", "--input-type=module", "-e", PROBE],
		{
			encoding: "utf8",
			env: {
				...process.env,
				DB_MODULE: fileURLToPath(new URL("./index.ts", import.meta.url)),
				LOCAL_DB_MODULE: fileURLToPath(new URL("./local.ts", import.meta.url)),
			},
		},
	);

	expect(run.stderr).toBe("");
	const probe = JSON.parse(run.stdout) as {
		remote: string;
		reachedByIndex: string[];
		localImport: string;
	};
	expect(probe.remote).toBe("ok");
	// the probe saw index.ts's graph, not an empty hook
	expect(probe.reachedByIndex).toContain("@libsql/client/http");
	expect(
		probe.reachedByIndex.filter((s) =>
			/(^|\/)local(\.[jt]s)?$|sqlite3|^libsql$/.test(s),
		),
	).toEqual([]);
	expect(probe.localImport).toBe("native libsql unavailable");
});
