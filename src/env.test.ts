import { expect, test } from "vitest";
import { type ParseOptions, parseEnv as parse } from "./env";

const local = { allowFileUrl: true };
const worker = { allowFileUrl: false };

// the Worker's rules unless a test names others
const parseEnv = (
	source: Record<string, string | undefined>,
	options: ParseOptions = worker,
) => parse(source, options);

const valid = {
	PUBLIC_URL: "https://app.connect.better.giving",
	TURSO_DATABASE_URL: "libsql://connector-better-giving.turso.io",
	TURSO_AUTH_TOKEN: "sentinel-token-0123456789",
	BETTER_AUTH_SECRET: "sentinel-auth-secret-0123456789abcdef",
	CONNECTION_KEY_SECRET: "sentinel-key-secret-0123456789abcdef",
};

function messageOf(run: () => unknown): string {
	try {
		run();
	} catch (error) {
		return (error as Error).message;
	}
	throw new Error("expected a throw");
}

test("a valid environment parses", () => {
	expect(parseEnv(valid)).toStrictEqual(valid);
});

test("OPENAI_APPS_CHALLENGE is optional, and empty counts as unset without echoing a value", () => {
	const token = "openai-challenge-sentinel";

	expect(parseEnv(valid).OPENAI_APPS_CHALLENGE).toBeUndefined();
	expect(
		parseEnv({ ...valid, OPENAI_APPS_CHALLENGE: "" }).OPENAI_APPS_CHALLENGE,
	).toBeUndefined();
	expect(
		parseEnv({ ...valid, OPENAI_APPS_CHALLENGE: token }).OPENAI_APPS_CHALLENGE,
	).toBe(token);

	const message = messageOf(() =>
		parseEnv({
			...valid,
			PUBLIC_URL: "not a url",
			OPENAI_APPS_CHALLENGE: token,
		}),
	);
	expect(message).toContain("PUBLIC_URL");
	expect(message).not.toContain(token);
});

test.each(["BETTER_AUTH_SECRET", "CONNECTION_KEY_SECRET"] as const)(
	"a missing %s names the variable and echoes no value",
	(name) => {
		const message = messageOf(() => parseEnv({ ...valid, [name]: undefined }));

		expect(message).toContain(name);
		for (const value of Object.values(valid)) {
			expect(message).not.toContain(value);
		}
	},
);

test("an empty string counts as unset", () => {
	expect(() => parseEnv({ ...valid, BETTER_AUTH_SECRET: "" })).toThrow(
		/BETTER_AUTH_SECRET/,
	);
	expect(() => parseEnv({ ...valid, TURSO_AUTH_TOKEN: "" })).toThrow(
		/TURSO_AUTH_TOKEN/,
	);
});

test("a secret under 32 characters is refused without echoing it", () => {
	const short = "sentinel-31-characters-long-xyz";
	const message = messageOf(() =>
		parseEnv({ ...valid, BETTER_AUTH_SECRET: short }),
	);

	expect(message).toContain("BETTER_AUTH_SECRET");
	expect(message).not.toContain(short);
});

test("PUBLIC_URL is an https origin, or http only on localhost", () => {
	expect(() =>
		parseEnv({ ...valid, PUBLIC_URL: "http://app.connect.better.giving" }),
	).toThrow(/PUBLIC_URL/);
	expect(() =>
		parseEnv({ ...valid, PUBLIC_URL: "https://app.connect.better.giving/mcp" }),
	).toThrow(/PUBLIC_URL/);
	expect(
		parseEnv({ ...valid, PUBLIC_URL: "http://localhost:3000/" }).PUBLIC_URL,
	).toBe("http://localhost:3000");
});

test("a remote database without a token is refused alongside other problems", () => {
	const message = messageOf(() =>
		parseEnv({
			...valid,
			TURSO_AUTH_TOKEN: undefined,
			BETTER_AUTH_SECRET: undefined,
		}),
	);

	expect(message).toMatch(/^TURSO_AUTH_TOKEN: /m);
	expect(message).toMatch(/^BETTER_AUTH_SECRET: /m);
	for (const value of Object.values(valid)) {
		expect(message).not.toContain(value);
	}
});

test("a file: database needs no token when file URLs are allowed", () => {
	const file = { ...valid, TURSO_DATABASE_URL: "file:local.db" };

	expect(
		parseEnv({ ...file, TURSO_AUTH_TOKEN: undefined }, local).TURSO_AUTH_TOKEN,
	).toBeUndefined();
	expect(parseEnv(file, local).TURSO_DATABASE_URL).toBe("file:local.db");
});

test("a file: database is refused in the Worker without echoing it", () => {
	const message = messageOf(() =>
		parseEnv(
			{ ...valid, TURSO_DATABASE_URL: "file:sentinel-local.db" },
			worker,
		),
	);

	expect(message).toMatch(/^TURSO_DATABASE_URL: .*Worker/m);
	expect(message).not.toContain("sentinel");
	expect(parseEnv(valid, worker)).toStrictEqual(valid);
});
