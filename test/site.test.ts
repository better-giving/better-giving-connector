import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/app";
import {
	ACCESS_TOKEN_EXPIRES_IN,
	lifetimeLabel,
	RATE_LIMIT_RETENTION,
	REFRESH_TOKEN_EXPIRES_IN,
	SESSION_EXPIRES_IN,
} from "../src/auth/token-lifetimes";
import type { Db } from "../src/db";
import { PLATFORM_ORIGIN } from "../src/deployment/origin";
import { ACTIONS } from "../src/mcp/actions";
import { LOCAL_TOOLS } from "../src/mcp/local";
import { SITE_PRELOAD } from "../src/pages/fonts";
import { TOOL_ROWS } from "../src/site/docs";
import { fakeDeployment } from "./fake-deployment";
import { BASE, env, warmUp } from "./harness";
import type { Call } from "./oauth";
import { preloads, reachesOutside, stripStyle, styleOf } from "./pages";
import { freshDb } from "./support";

let db: Db;
let call: Call;

beforeEach(async () => {
	db = await freshDb();
	const served = createApp({
		env,
		db,
		fetch: fakeDeployment().fetch,
		platformOrigin: PLATFORM_ORIGIN,
	});
	call = async (req) => served.request(req);
	// Auth seeds its tables on the first request. Wait for that before the
	// database closes, the way the other app tests do.
	await warmUp(call);
	return () => db.close();
});

afterEach(() => {
	vi.restoreAllMocks();
});

const get = (path: string) => call(new Request(`${BASE}${path}`));

type FactEntry = { term: string; terms: string; fields: Map<string, string> };

const plain = (html: string) =>
	html
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();

// Each `<dl class="ds-facts">` of a page as its `<div><dt>…</dt><dd>…</dd></div>` entries:
// the term as plain text, its raw markup, and each dd's key span mapped to its value.
function factLists(html: string): FactEntry[][] {
	return [...html.matchAll(/<dl class="ds-facts">(.*?)<\/dl>/gs)].map((list) =>
		[
			...(list[1] ?? "").matchAll(
				/<div>\s*<dt>(.*?)<\/dt>((?:\s*<dd>.*?<\/dd>)+)\s*<\/div>/gs,
			),
		].map(([, dt = "", dds = ""]) => ({
			term: plain(dt),
			terms: dt,
			fields: new Map(
				[
					...dds.matchAll(
						/<dd>\s*<span\s[^>]*class="ds-facts-key"[^>]*>(.*?)<\/span>(.*?)<\/dd>/gs,
					),
				].map(
					([, key = "", value = ""]) => [plain(key), plain(value)] as const,
				),
			),
		})),
	);
}

const NAV_PATHS = ["/docs", "/support", "/privacy", "/terms"];

// The links of one nav container, in order, with whether each is marked current.
function navLinks(html: string, open: RegExp, linkClass: string) {
	const nav = html.match(open)?.[1] ?? "";
	return [
		...nav.matchAll(
			new RegExp(
				`<a class="${linkClass}" href="([^"]+)"( aria-current="page")?>`,
				"g",
			),
		),
	].map((m) => ({ href: m[1], current: m[2] !== undefined }));
}

const BAR_NAV = /<nav class="ds-site-nav-links"[^>]*>([\s\S]*?)<\/nav>/;
const MENU_NAV = /<nav id="site-menu"[^>]*>([\s\S]*?)<\/nav>/;

test.each(NAV_PATHS)(
	"%s marks itself once in the bar and once in the menu, with all four links in each",
	async (path) => {
		const html = await (await get(path)).text();

		for (const [nav, linkClass] of [
			[BAR_NAV, "ds-site-nav-link"],
			[MENU_NAV, "ds-site-nav-menu-link"],
		] as const) {
			const links = navLinks(html, nav, linkClass);
			expect(links.map((l) => l.href)).toEqual(NAV_PATHS);
			expect(links.filter((l) => l.current).map((l) => l.href)).toEqual([path]);
		}
		expect(html).toContain('<main id="main" tabindex="-1">');
	},
);

test.each(NAV_PATHS)(
	"%s starts with the menu closed, and a skip link to the main region",
	async (path) => {
		const html = await (await get(path)).text();
		const toggle = html.match(/<button\b[^>]*ds-site-nav-toggle[^>]*>/)?.[0];

		expect(toggle).toContain('aria-label="Menu"');
		expect(toggle).toContain('aria-expanded="false"');
		expect(toggle).toContain('aria-controls="site-menu"');
		expect(html.match(/<nav id="site-menu"[^>]*>/)?.[0]).toMatch(/\shidden\b/);
		expect(html).toContain('<a class="ds-site-nav-skip" href="#main">');
		expect(html).toContain('<main id="main"');
	},
);

test.each(NAV_PATHS)("%s is an html page", async (path) => {
	const res = await get(path);

	expect(res.status).toBe(200);
	expect(res.headers.get("content-type")).toMatch(/text\/html/);
	const html = await res.text();
	expect(html).toContain("<!doctype html>");
	expect(html).toContain("<title>");
	expect(html).toContain('<main id="main"');
	expect(html).not.toContain("://connect.better.giving");
});

test("pages forbid framing and set no script or default source, so the inline scripts run", async () => {
	const res = await get("/docs");
	const csp = res.headers.get("content-security-policy") ?? "";

	expect(csp).toContain("frame-ancestors 'none'");
	expect(csp).not.toMatch(/script-src/);
	expect(csp).not.toMatch(/default-src/);
	expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	// the page carries two inline scripts: the dark class and the nav disclosure
	expect([
		...(await res.text()).matchAll(/<script>[\s\S]*?<\/script>/g),
	]).toHaveLength(2);
});

test.each(["/privacy", "/terms", "/docs", "/support"])(
	"%s is set in the registry's faces and colors, from this origin",
	async (path) => {
		const html = await (await get(path)).text();
		const css = styleOf(html);

		expect(css).toMatch(/font:[^;}]*var\(--font-body\)/);
		expect(css).toContain('"Red Hat Round Text"');
		expect(css).toMatch(/var\(--primary\)/);
		expect(css).not.toContain("system-ui");
		expect(css).not.toContain("prefers-color-scheme");
		expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		// no third-party request: a page loads nothing from another origin
		expect(html).not.toMatch(
			/<(link|script|img|video|source|track)\b[^>]*(src|href)="https?:/,
		);
		expect(reachesOutside(css)).toBeUndefined();
		expect(preloads(html)).toEqual(
			SITE_PRELOAD.map((href) => ({
				href,
				as: "font",
				type: "font/woff2",
				crossorigin: true,
			})),
		);
	},
);

// Runs the page's inline script against a stub browser: a media query whose
// match the test flips, and the <html> class list.
function runDarkScript(script: string, matches: boolean) {
	const classes = new Set<string>();
	const listeners: Array<() => void> = [];
	const query = {
		matches,
		addEventListener: (type: string, fn: () => void) => {
			if (type === "change") listeners.push(fn);
		},
	};
	let asked = "";
	const documentElement = {
		classList: {
			toggle: (name: string, force: boolean) => {
				if (force) classes.add(name);
				else classes.delete(name);
				return force;
			},
		},
	};
	new Function("matchMedia", "document", script)(
		(q: string) => {
			asked = q;
			return query;
		},
		{ documentElement },
	);
	return {
		classes,
		asked: () => asked,
		change(next: boolean) {
			query.matches = next;
			for (const fn of listeners) fn();
		},
	};
}

// The dark script is the inline script that reads the scheme.
const darkScript = (html: string) =>
	[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find((m) =>
		m[1]?.includes("prefers-color-scheme"),
	);
const inlineScript = (html: string) => darkScript(html)?.[1] ?? "";

test("the site sets the registry's dark class from the browser's scheme and follows changes", async () => {
	const script = inlineScript(await (await get("/docs")).text());

	const dark = runDarkScript(script, true);
	expect(dark.asked()).toBe("(prefers-color-scheme: dark)");
	expect([...dark.classes]).toEqual(["dark"]);
	dark.change(false);
	expect([...dark.classes]).toEqual([]);
	dark.change(true);
	expect([...dark.classes]).toEqual(["dark"]);

	const light = runDarkScript(script, false);
	expect([...light.classes]).toEqual([]);
	light.change(true);
	expect([...light.classes]).toEqual(["dark"]);
});

test.each(["/privacy", "/terms", "/docs", "/support"])(
	"%s runs the dark script before the stylesheet, so first paint has the class",
	async (path) => {
		const html = await (await get(path)).text();
		const dark = darkScript(html);
		const at = dark?.index ?? -1;

		// a blocking classic script: defer, async or type=module would run it after paint
		expect(dark?.[0].startsWith("<script>")).toBe(true);
		expect(at).toBeGreaterThan(html.indexOf("<head>"));
		expect(at).toBeLessThan(html.indexOf("<style>"));
		expect(at).toBeLessThan(html.indexOf("<body>"));
	},
);

test("the page is readable without the script, and follows the registry's .dark variables", async () => {
	const css = styleOf(await (await get("/docs")).text());

	// light is the registry's base
	expect(css).toContain("var(--background)");
	// the page's own rules read only the registry's variables, which carry the
	// :root.dark block, so dark needs no rule of the page's own
	expect(css).toMatch(/:root\.dark[^{]*\{/);
	const own = readFileSync("src/site/site.css", "utf8").replace(
		/\/\*[\s\S]*?\*\//g,
		"",
	);
	expect(own).not.toMatch(/\.dark\b/);
});

const siteSource = () =>
	readFileSync("src/site/site.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test("the site draws its focus ring with the registry's --ring, not --primary", () => {
	const rule = siteSource().match(/:focus-visible\s*\{([^}]*)\}/)?.[1] ?? "";

	expect(rule).toMatch(/outline:[^;]*var\(--ring\)/);
	expect(rule).not.toContain("var(--primary)");
});

test("site.css holds no color of its own: every color is a registry variable", () => {
	const own = siteSource();

	expect(own).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
	expect(own).not.toMatch(/\b(rgba?|hsla?|oklch)\(/i);
	// the read is live: the file does name registry colors
	expect(own).toContain("var(--background)");
});

test("every face a page's stylesheet names is served as a font", async () => {
	const html = await (await get("/docs")).text();
	const urls = [
		...new Set(
			[...styleOf(html).matchAll(/url\((\/assets\/fonts\/[^)]+)\)/g)].map(
				(m) => m[1] ?? "",
			),
		),
	];

	// the stylesheet names every face the route serves, not a subset
	const served = [...new Set(preloads(html).map((p) => p.href))];
	expect(urls.length).toBeGreaterThan(served.length);
	for (const href of served) expect(urls).toContain(href);
	for (const url of urls) {
		const res = await get(url);
		expect(res.status, url).toBe(200);
		expect(res.headers.get("content-type")).toBe("font/woff2");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
		expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
	}
});

test.each(["/privacy", "/terms", "/docs", "/support"])(
	"%s preloads fonts that the route serves as woff2",
	async (path) => {
		for (const { href } of preloads(await (await get(path)).text())) {
			const res = await get(href);
			expect(res.status, href).toBe(200);
			expect(res.headers.get("content-type"), href).toBe("font/woff2");
			expect((await res.arrayBuffer()).byteLength, href).toBeGreaterThan(0);
		}
	},
);

test.each([
	"/assets/fonts/constructor",
	"/assets/fonts/__proto__",
	"/assets/fonts/toString",
	"/assets/fonts/Missing.woff2",
	"/assets/fonts/..%2fRedHatRoundText-Regular.woff2",
	"/assets/fonts/%2e%2e%2fRedHatRoundText-Regular.woff2",
	"/assets/fonts/RedHatRoundText-Regular.woff2/",
])("%s is not a font", async (path) => {
	expect((await get(path)).status).toBe(404);
});

test("privacy and terms use the filled wording and the version", async () => {
	const privacy = await (await get("/privacy")).text();
	const terms = await (await get("/terms")).text();
	const support = await (await get("/support")).text();
	const both = privacy + terms + support;

	expect(privacy).toContain("Version 1.5");
	expect(privacy).toContain("Effective date: 2026-12-13");
	expect(privacy).toContain("Last updated: 2026-12-13");
	expect(terms).toContain("Version 1.1");
	expect(terms).toContain("Effective date: 2026-10-28");
	expect(both).not.toContain("[EFFECTIVE DATE]");
	expect(both).not.toContain("[30]");
	expect(both).not.toContain("[APPLICATION LOG");
	expect(both).not.toContain("[TRANSFER MECHANISM");
	expect(both).not.toContain("[by email or in the dashboard]");
	expect(both).not.toContain("[and open source]");
	expect(both).not.toContain("[DATA PROCESSING TERMS");
	expect(both).not.toContain("Data Privacy Framework");
	expect(both).not.toContain('class="placeholder"');
	// privacy says "placeholder email address" on purpose; support has no such wording
	expect(stripStyle(support)).not.toMatch(/placeholder/i);

	expect(REFRESH_TOKEN_EXPIRES_IN).toBe(60 * 60 * 24 * 90);
	expect(ACCESS_TOKEN_EXPIRES_IN).toBe(60 * 60);
	expect(SESSION_EXPIRES_IN).toBe(60 * 60 * 24 * 365);
	expect(privacy).toContain(
		`A refresh token expires after ${lifetimeLabel(REFRESH_TOKEN_EXPIRES_IN)} without use.`,
	);
	expect(privacy).toContain(
		`An access token expires after ${lifetimeLabel(ACCESS_TOKEN_EXPIRES_IN)}.`,
	);
	expect(privacy).toContain(
		`A session lasts up to ${lifetimeLabel(SESSION_EXPIRES_IN)}.`,
	);
	expect(lifetimeLabel(REFRESH_TOKEN_EXPIRES_IN)).toBe("90 days");
	expect(lifetimeLabel(ACCESS_TOKEN_EXPIRES_IN)).toBe("1 hour");
	expect(lifetimeLabel(SESSION_EXPIRES_IN)).toBe("1 year");

	const flat = privacy.replace(/\s+/g, " ");
	expect(flat).toContain(
		"Cloudflare keeps these logs for up to 7 days, then deletes them. We don&#39;t send these logs to any other service.",
	);
	expect(privacy).not.toContain("up to 30 days");
	expect(flat).toContain("We respond within 30 days (or as required by law).");
	expect(flat).toContain(
		"If we receive a request about donor data, we will forward it to the relevant nonprofit.",
	);
	expect(support).toContain("Response time: 30 days.");
	expect(terms).toContain(
		"no sooner than 30 days after we post notice on this page,",
	);
	expect(privacy).toContain(
		"We store data in the United States. Requests are handled on Cloudflare&#39;s global network, near the client, so a request may be processed outside the United States. When personal data from the EU or UK is transferred, we rely on the European Commission&#39;s Standard Contractual Clauses and the UK Addendum.",
	);
	expect(flat).toContain(
		'We will post updates on this page and change the &quot;Last updated&quot; date. For material changes, we will post a notice on this page and, where we have a contact address for your organization through your Better Giving account, notify that address, at least 30 days before the change takes effect. Earlier versions are listed in the <a href="#changelog">changelog</a> below.',
	);
	expect(terms).toContain(
		'The <a href="https://github.com/better-giving/better-giving-connector">Better Giving connector</a> and Better Giving Standalone are open source.',
	);
	expect(terms).toContain(
		"Nonprofits that need a data processing agreement can request one at support@better.giving.",
	);

	expect(privacy).toContain("AES-256-GCM");
	expect(privacy).toContain("Better Giving, Inc.");
	expect(privacy).toContain("18 Cottekill Rd, Rosendale, NY 12472");
	expect(privacy).toContain("support@better.giving");
	expect(privacy).toContain("security@better.giving");
	expect(flat).toContain(
		"Tool requests and results are held in memory only while a request runs and are not written to our logs. The one part we store is an unpublished edit to a live campaign, kept as a campaign draft (Section 2.1).",
	);
	expect(flat).toContain("<dt>Campaign drafts</dt>");
	expect(flat).toContain(
		"For data about a nonprofit&#39;s donors, supporters and campaigns that passes through the Connector (Section 2.2), including the campaign drafts we store (Section 2.1), the ",
	);
	expect(flat).toContain(
		"as you left them. We hold drafts as processor for the nonprofit (Section 1).",
	);
	expect(flat).toContain(
		"<li>To keep an unpublished edit to a live campaign until you publish or discard it.</li>",
	);
	expect(flat).toContain(
		"Donor and campaign data the Connector handles, including campaign drafts, is controlled by the nonprofit.",
	);
	expect(flat).not.toContain("passes through the Connector, including");
	expect(flat).toContain(
		"For the operator&#39;s account and connection data (Section 2.1, except campaign drafts), we are the <strong>controller</strong>.",
	);
	expect(flat).toContain(
		"Donors, and anyone else that data is about, who want to exercise rights over it should contact the nonprofit that holds it.",
	);
	expect(flat).not.toContain("Donors who want");
	expect(flat).toContain(
		"This deletes the encrypted connection key, the OAuth tokens and any campaign drafts stored here, and asks that account to revoke the key.",
	);
	expect(flat).toContain(
		"An unpublished edit you make to a live campaign through your AI assistant: the campaign&#39;s settings and page content as you left them.",
	);
	expect(flat).toContain(
		"<strong>Campaign drafts</strong> are deleted when you publish or discard the edit, when the connection ends, or by the daily sweep once a draft has gone 30 days without a change.",
	);
	expect(flat).toContain(
		"Better Giving revokes a connection key after 90 days without use. Revoked keys can no longer be used and are deleted 30 days after they&#39;re revoked.",
	);
	expect(flat).toContain(
		"You connect by signing in at better.giving and pressing Allow. Connections made earlier to another Better Giving site keep working until you disconnect them.",
	);
	expect(flat).not.toContain("30 days later");
	expect(flat).not.toContain("kept until your account is deleted");
	// The 30-day deletion period appears only in the retention sentence and the changelog.
	expect(flat.match(/\d+\s+days\s+after/gi)).toEqual([
		"30 days after",
		"30 days after",
	]);
	expect(flat).toContain(
		"Set by the Connector (better.giving) and your Better Giving account, when you connect",
	);
	const [stored = [], recipients = []] = factLists(privacy);
	const storedSources: Record<string, string> = {
		"Operator account identifier": "Created when you connect a site",
		"Connected site details":
			"Set by the Connector (better.giving) and your Better Giving account, when you connect",
		"Site connection key": "Your Better Giving site",
		"OAuth client records": "Your AI assistant",
		"Rate-limit counters": "The request",
		"Sessions and tokens": "Generated when you connect",
		"Campaign drafts": "You, through your AI assistant",
	};
	expect(stored.map((e) => e.term)).toEqual(Object.keys(storedSources));
	for (const entry of stored) {
		expect(entry.fields.get("Source"), entry.term).toBe(
			storedSources[entry.term],
		);
	}
	const unescaped = (fields: Map<string, string>) =>
		Object.fromEntries([...fields].map(([k, v]) => [k, unescapeHtml(v)]));
	expect(stored.map((e) => unescaped(e.fields).Examples)).toEqual([
		'A random ID and a placeholder email address at @connection.invalid. The stored account name is the constant "Better Giving connection". No name or email address is collected.',
		"Site origin (URL) and organization name",
		"Credential that lets the Connector act on your site. Encrypted at rest with AES-256-GCM, under a key held as an encrypted secret on the Cloudflare Worker that runs the Connector, separate from the database.",
		"Client ID, name, redirect URLs, optional contacts, logo, policy URLs, and metadata supplied by the app developer, and an encrypted client secret. Contacts may include the developer's email.",
		"A counter whose key is the client IP address and the endpoint. An IPv6 address is stored as its /64. When a client IP address is not available, that endpoint has one shared counter.",
		expect.stringMatching(
			/^A session record for each connection\..*one-way \(SHA-256\) hashes.*for \d+ seconds, and the daily sweep deletes it within a day after that\.$/,
		),
		"An unpublished edit you make to a live campaign through your AI assistant: the campaign's settings and page content as you left them. We hold drafts as processor for the nonprofit (Section 1).",
	]);
	expect(recipients.map((e) => [e.term, unescaped(e.fields)])).toEqual([
		[
			"Cloudflare, Inc.",
			{
				Role: "Hosting, request logs, and DNS",
				Location:
					"Cloudflare's global network; a request is handled near the client",
			},
		],
		[
			"Turso / ChiselStrike",
			{ Role: "Database", Location: "AWS us-east-1, United States" },
		],
		[
			"Your Better Giving account",
			{ Role: "Destination of your requests", Location: "better.giving" },
		],
		[
			"Your AI assistant",
			{
				Role: "The assistant you chose to connect",
				Location: "Governed by its provider's privacy policy",
			},
		],
	]);
	expect(flat).not.toContain("Where that account runs");
	expect(flat).toContain(
		"stored as one-way (SHA-256) hashes, not the tokens themselves.",
	);
	expect(flat).toContain(
		"To handle a retried refresh, the latest token response is also kept encrypted. It can be used only for 30 seconds, and the daily sweep deletes it within a day after that.",
	);
	expect(flat).toContain("The session token is stored as the token itself.");
	expect(flat).toContain(
		"A random ID and a placeholder email address at @connection.invalid. The stored account name is the constant &quot;Better Giving connection&quot;. No name or email address is collected.",
	);
	expect(flat).toContain(
		"OAuth client registrations store a client ID, a name, redirect URLs, optional contacts, a logo, policy URLs, and metadata supplied by the app developer, and an encrypted client secret. Contacts may include the developer&#39;s email. They are kept while the app remains registered; contact us to have one removed.",
	);
	expect(flat).not.toMatch(/no personal data/i);
	expect(flat).toContain(
		"A consent record of which app was authorized, and which scopes, is deleted with the connection.",
	);
	expect(flat).toContain(
		"<strong>Read-only access</strong>: an AI assistant can ask for read-only access. A read-only connection can view your Better Giving account and site but not change anything.",
	);
	expect(flat).toContain(
		"Authorization codes are single-use, stored as one-way (SHA-256) hashes, not the codes themselves, and expire within minutes. The row holds the authorization request details, not the code, until the code is used or it expires.",
	);
	expect(flat).toContain(
		"A counter whose key is the client IP address and the endpoint. An IPv6 address is stored as its /64. When a client IP address is not available, that endpoint has one shared counter.",
	);
	expect(flat).toContain(
		`A counter is deleted when its last request is more than ${lifetimeLabel(RATE_LIMIT_RETENTION)} old.`,
	);
	expect(flat).toContain(
		"under a key held as an encrypted secret on the Cloudflare Worker that runs the Connector, separate from the database.",
	);
	expect(privacy).toContain("We do not use analytics or telemetry.");
	expect(privacy).toContain(
		"Your Better Giving site receives the connection key with each request.",
	);
	expect(flat).toContain(
		'href="https://github.com/better-giving/better-giving-connector"',
	);
	expect(flat).toContain("open source");
	expect(flat).toContain("No system is perfectly secure.");
	expect(flat).not.toMatch(/\bnever\b|\bguarantee\b/i);
	expect(flat.match(/\bsecure\b/gi)).toEqual(["secure"]);
	expect(privacy).toContain("California Consumer Privacy Act");
	expect(privacy).toContain("GDPR Article 6(1)(b)");
	expect(privacy).not.toMatch(/does not keep it/i);
	expect(privacy).not.toMatch(/not retained/i);
	expect(terms).toContain("at least 18");
	expect(terms).toContain("State of New York");
	expect(terms).toContain("New York courts");
	expect(terms).toContain("OR $100");

	expect(flat).toContain(
		"California residents may request to know, delete, or correct personal information and will not be discriminated against for exercising these rights. Contact support@better.giving.",
	);
	expect(flat).toContain(
		"When we act as processor for a nonprofit (see &quot;Our role&quot; in Section 1), Cloudflare, Inc. is our sub-processor for hosting, and Turso / ChiselStrike is our sub-processor for the campaign drafts we store. Tool requests and results pass through Cloudflare only while a request runs and are not logged. Nonprofits can request our data processing agreement and current sub-processor list at support@better.giving.",
	);
	expect(flat).toContain(
		"Campaign photos in the Connector&#39;s views load straight from image storage run by Vercel Inc. When your AI assistant&#39;s app shows a photo, your device requests it from Vercel, which receives your IP address and browser details, as any website does. The Connector itself sends no data to Vercel.",
	);
	expect(flat).toContain(
		"<strong>Hosting request logs:</strong> Cloudflare, Inc. runs the Connector and records one entry for each request: the request method and full address, the request headers, the response status, and how long it took. Each entry includes your IP address, the approximate location Cloudflare works out from it (country, region, city, postal code, coordinates and time zone), your network provider, and your browser or client type and language. Cloudflare replaces the values of cookies and of sign-in, token and key headers with a placeholder. The address of a sign-in step can include a one-time code, which cannot be used again. Request and response bodies, which carry tool requests and results, are not recorded. Our application logs are stored in the same place.",
	);
	expect(terms).toContain(
		"Anthropic is not a party to these Terms and is not responsible for the Connector.",
	);
	// Counsel allows Anthropic in exactly one terms sentence; guard against a
	// second mention creeping in (the cross-page absence is checked below).
	expect(terms.match(/Anthropic/g)).toHaveLength(1);
	expect(privacy).toContain('<h2 id="changelog">13. Changelog</h2>');
	expect(privacy).toContain(
		'listed in the <a href="#changelog">changelog</a> below.',
	);
	expect(terms).toContain('<h2 id="changelog">15. Changelog</h2>');
	expect(terms).not.toContain("AngelProtocolFinance");
	expect(privacy).not.toContain("AngelProtocolFinance");
	const termsFlat = terms.replace(/\s+/g, " ");
	expect(flat).toContain(
		"Version 1.5, effective 2026-12-13: lists campaign drafts, the unpublished campaign edits we store, and when they are deleted.",
	);
	expect(flat).toContain(
		"Version 1.4, effective 2026-12-12: moves hosting and request logs from Vercel Inc. to Cloudflare, Inc., names the 7-day log retention and what request logs hold, holds the encryption key as a Cloudflare Worker secret, says a request may be handled outside the United States, and says campaign photos load from Vercel.",
	);
	expect(flat).toContain(
		"Version 1.3, effective 2026-10-28: deletes revoked connection keys 30 days after they&#39;re revoked.",
	);
	expect(privacy).toContain(
		"Version 1.2, effective 2026-10-28: new connections always go through better.giving; removes the option to connect your own site&#39;s address.",
	);
	expect(flat).toContain(
		"Version 1.1, effective 2026-10-27: adds read-only access.",
	);
	expect(flat).toContain(
		"Version 1.0, effective 2026-10-25: first published version.",
	);
	expect(termsFlat).toContain(
		"Version 1.1, effective 2026-10-28: new connections always go through better.giving; removes the option to connect your own site&#39;s address.",
	);
	expect(termsFlat).toContain(
		"Version 1.0, effective 2026-10-25: first published version.",
	);

	expect(termsFlat).toContain(
		"You connect a Better Giving account by signing in at better.giving. Connections made earlier to another Better Giving site keep working until you disconnect them.",
	);
	// The changelogs name the removed option, so only the bodies above them are checked.
	const ownSite =
		/\bown (Better Giving )?site|site&#39;s address|Standalone site you connect to|type (your|the) [^.]*address/i;
	expect(flat.indexOf('id="changelog"')).toBeGreaterThan(0);
	expect(termsFlat.indexOf('id="changelog"')).toBeGreaterThan(0);
	expect(flat.split('id="changelog"')[0]).not.toMatch(ownSite);
	expect(termsFlat.split('id="changelog"')[0]).not.toMatch(ownSite);
});

test("/llms.txt is served as plain text and names the server URL", async () => {
	const res = await get("/llms.txt");
	const text = await res.text();

	expect(res.status).toBe(200);
	expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
	expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	expect(text).toContain("https://app.connect.better.giving/mcp");
});

test("every connector page /llms.txt links to is served", async () => {
	const text = await (await get("/llms.txt")).text();
	const paths = [
		...text.matchAll(/\]\(https:\/\/app\.connect\.better\.giving(\/[^)]*)\)/g),
	].map((m) => m[1] ?? "");

	expect(paths).toEqual(
		expect.arrayContaining(["/docs", "/support", "/privacy", "/terms"]),
	);
	for (const path of paths) expect((await get(path)).status, path).toBe(200);
});

test("/docs and /llms.txt link to Gemini with the server URL filled in", async () => {
	for (const path of ["/docs", "/llms.txt"]) {
		const text = await (await get(path)).text();
		const link = text.match(
			/https:\/\/gemini\.google\.com\/customize\/connectors\?[^\s"]+/,
		)?.[0];

		expect(link && new URL(link).searchParams.get("mcp_url"), path).toBe(
			"https://app.connect.better.giving/mcp",
		);
	}
});

test("docs and support describe the connector and name the support address", async () => {
	const docs = await (await get("/docs")).text();
	const support = await (await get("/support")).text();
	const privacy = await (await get("/privacy")).text();
	const terms = await (await get("/terms")).text();

	expect(docs).toContain("https://app.connect.better.giving/mcp");
	expect(docs).toContain('href="/demo.mp4"');
	expect(docs).toContain('src="/demo.vtt"');
	expect(docs).toContain("moves no money");
	const docsFlat = docs.replace(/\s+/g, " ");
	expect(docsFlat).toContain(
		"images only from there and from photo storage run by Vercel. They",
	);
	expect(docsFlat).toContain(
		"Disconnect the connector in your AI assistant. That deletes the connection stored here, including any unpublished campaign drafts, and asks that account to revoke the key. If a",
	);
	expect(docsFlat).not.toContain("Better Giving&#39;s photo storage");
	expect(support.replace(/\s+/g, " ")).toContain(
		"Disconnect Better Giving in your AI assistant&#39;s connector settings. That deletes the connection stored here, including any unpublished campaign drafts, and asks that account to revoke the key. If a tool tells you to reconnect, the account refused the key or moved: connect again.",
	);
	expect(docs).toContain("Better Giving logo");
	expect(docs).toContain('rel="icon" href="/icon.svg"');
	expect(stripStyle(docs)).not.toMatch(/placeholder/i);
	expect(docs).not.toMatch(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i);
	expect(support).toContain("support@better.giving");
	expect(support).toContain("security@better.giving");
	expect(support).not.toContain("has not been published yet");
	expect(support).toMatch(/does not move money/);

	const pages = docs + support + privacy + terms;
	expect(pages).not.toMatch(/self-hosted/i);
	expect(pages).not.toMatch(/Claude|ChatGPT|OpenAI/);
	// Counsel requires naming Anthropic in one approved terms sentence (Section
	// 4); it must not appear on any other page.
	expect(docs + support + privacy).not.toMatch(/Anthropic/);
	expect(docs).toContain("better.giving");
	expect(docs).toContain(
		"Sign in to your Better Giving account and press Allow.",
	);
	expect(support).toContain(
		"Sign in to your Better Giving account and press Allow.",
	);
	expect(docs + support).not.toMatch(/type (your|the)|site&#39;s address/i);
	expect(docs).toContain("in cash or by check");
	expect(docs).toContain("distinguishing note");
	expect(docs).toContain("explicit yes");
	expect(docsFlat).toMatch(
		/Publish or end a campaign\. .*?waits for your explicit yes\. Pressing Publish, or confirming End campaign, on a card is your yes\./,
	);
	expect(docsFlat).toContain(
		"Unpublish a campaign, so donors can&#39;t see it until you publish it again. Your AI assistant waits for your explicit yes. Confirming Unpublish on a card is your yes.",
	);
	expect(docsFlat).toMatch(
		/Sensitive write:.*?explicit yes\. Pressing Publish, or confirming Unpublish or End campaign, on a card is your yes\./,
	);
	expect(docs).toContain("general fund");
	expect(docs).not.toMatch(/bank transfer/i);
	expect(docs).toContain("For the amount raised, use fundraising results.");
	expect(docs).toContain("including the donation");
	expect(docs).toContain("<h2>Example prompts</h2>");
	expect(docs).toContain("<h2>Troubleshooting</h2>");
	expect(docs).toContain("<h3>Available now</h3>");
	expect(docs).toContain("<h3>Coming to more accounts</h3>");
	expect(docs).toContain("Some aren&#39;t available on every account yet.");
	expect(docs).not.toMatch(/Record a 100 dollar check/);
	expect(docs).not.toMatch(/Platform|Standalone|alpha/);
	expect(docs).not.toContain("leaves out a form");
	// Every line under "Available now" holds on every site, so no one site's limits.
	expect(docs).not.toMatch(/4 MB|15 minutes|version it read/);
	expect(support).toContain("in cash or by check");
	expect(privacy).toContain("your AI assistant");
});

test("the logo is a square svg and a 512px png", async () => {
	const svg = await get("/icon.svg");
	const png = await get("/icon-512.png");

	expect(svg.status).toBe(200);
	expect(svg.headers.get("content-type")).toMatch(/image\/svg\+xml/);
	const svgText = await svg.text();
	expect(svgText).toContain('width="512"');
	expect(svgText).toContain('height="512"');
	expect(svgText).toContain('viewBox="0 0 512 512"');
	expect(svgText).toContain("<title>Better Giving</title>");
	expect(svgText).not.toContain("<script");
	expect(svgText).not.toContain("<image");
	expect(svgText).not.toMatch(/placeholder/i);

	expect(png.status).toBe(200);
	expect(png.headers.get("content-type")).toBe("image/png");
	const bytes = Buffer.from(await png.arrayBuffer());
	expect(bytes.subarray(0, 8)).toEqual(
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
	);
	expect(bytes.readUInt32BE(16)).toBe(512);
	expect(bytes.readUInt32BE(20)).toBe(512);
});

const unescapeHtml = (text?: string) =>
	text
		?.replace(/&#39;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&");

const NO_OWN_ERRORS = "Only the errors any tool can return, below.";

test("the docs tool reference lists every tool once, and only reads as Read", async () => {
	const docs = await (await get("/docs")).text();
	const reference = docs.match(
		/<h2>Tool reference<\/h2>.*?(<dl class="ds-facts">.*?<\/dl>)/s,
	)?.[1];
	expect(reference).toBeDefined();
	const rows = factLists(reference ?? "")
		.flat()
		.map((entry) => ({
			tool: entry.terms.match(/<code>(\w+)<\/code>/)?.[1],
			toolClass: entry.terms.match(
				/<span\s[^>]*class="ds-badge ds-badge-quiet"[^>]*>([^<]+)<\/span>/,
			)?.[1],
			effects: unescapeHtml(entry.fields.get("Side effects")),
			errors: unescapeHtml(entry.fields.get("Errors")),
		}));

	expect(docs).toContain("<h2>Tool reference</h2>");
	expect(rows.map((row) => row.tool).sort()).toEqual(
		[...ACTIONS, ...LOCAL_TOOLS].map((spec) => spec.tool).sort(),
	);
	for (const spec of [...ACTIONS, ...LOCAL_TOOLS]) {
		const row = rows.find((r) => r.tool === spec.tool);
		expect(row?.toolClass === "Read", spec.tool).toBe(
			spec.annotations.readOnlyHint === true,
		);
		const doc = TOOL_ROWS.find((r) => r.tool === spec.tool);
		expect(row?.toolClass, `${spec.tool} class`).toBe(doc?.class);
		expect(row?.effects, `${spec.tool} side effects`).toBe(doc?.effects);
		expect(row?.errors, `${spec.tool} errors`).toBe(
			doc?.errors?.join(" ") ?? NO_OWN_ERRORS,
		);
	}
	// Literal pins: the checks above read TOOL_ROWS, so swapped data would pass.
	const effectsOf = (tool: string) =>
		rows.find((r) => r.tool === tool)?.effects;
	const rowOf = (tool: string) => rows.find((r) => r.tool === tool);
	expect(effectsOf("list_campaigns")).toBe("None.");
	expect(rowOf("end_campaign")?.toolClass).toBe("Sensitive write");
	expect(rowOf("end_campaign")?.errors).toBe(NO_OWN_ERRORS);
	expect(rowOf("update_campaign_blocks")?.errors).toBe(
		[
			"Nothing is saved if the campaign changed since it was read. Read it again and retry.",
			"Nothing is saved if the campaign has ended. An ended campaign stays ended.",
			"Nothing is saved if the cover photo was not uploaded for this campaign. Make an upload link first.",
			"Not offered on this account any more. Use update_campaign_content instead.",
		].join(" "),
	);
	expect(effectsOf("end_campaign")).toBe(
		"Ends a campaign for good. It stops taking gifts.",
	);
});

test("the docs state the approximate per-connection rate limit", async () => {
	const docs = await (await get("/docs")).text();
	expect(docs).toContain("about 120 requests per minute");
	expect(docs).toContain("HTTP 429");
	expect(docs).toContain("rate_limited");
	expect(docs).toMatch(/no\s+Retry-After header/);
	expect(docs).toMatch(/passes that answer through without\s+retrying/);
});

test("the root path redirects to the docs", async () => {
	const res = await call(new Request(`${BASE}/`, { redirect: "manual" }));

	expect(res.status).toBe(302);
	expect(res.headers.get("location")).toBe("/docs");
});

test("the demo recording is an mp4", async () => {
	const res = await get("/demo.mp4");

	expect(res.status).toBe(200);
	expect(res.headers.get("content-type")).toBe("video/mp4");
	expect(res.headers.get("accept-ranges")).toBe("bytes");
	const bytes = Buffer.from(await res.arrayBuffer());
	expect(bytes.subarray(4, 8).toString()).toBe("ftyp");

	const partial = await call(
		new Request(`${BASE}/demo.mp4`, { headers: { range: "bytes=0-7" } }),
	);
	expect(partial.status).toBe(206);
	expect(partial.headers.get("content-range")).toBe(
		`bytes 0-7/${bytes.byteLength}`,
	);
	expect(Buffer.from(await partial.arrayBuffer()).byteLength).toBe(8);

	const size = bytes.byteLength;
	const overlong = await call(
		new Request(`${BASE}/demo.mp4`, {
			headers: { range: `bytes=0-${size}` },
		}),
	);
	expect(overlong.status).toBe(206);
	expect(overlong.headers.get("content-range")).toBe(
		`bytes 0-${size - 1}/${size}`,
	);
	expect(Buffer.from(await overlong.arrayBuffer()).byteLength).toBe(size);

	const tail = await call(
		new Request(`${BASE}/demo.mp4`, { headers: { range: "bytes=-8" } }),
	);
	expect(tail.status).toBe(206);
	expect(tail.headers.get("content-range")).toBe(
		`bytes ${size - 8}-${size - 1}/${size}`,
	);
	expect(Buffer.from(await tail.arrayBuffer())).toEqual(bytes.subarray(-8));

	const whole = await call(
		new Request(`${BASE}/demo.mp4`, {
			headers: { range: `bytes=-${size + 10}` },
		}),
	);
	expect(whole.status).toBe(206);
	expect(whole.headers.get("content-range")).toBe(
		`bytes 0-${size - 1}/${size}`,
	);

	const past = await call(
		new Request(`${BASE}/demo.mp4`, {
			headers: { range: `bytes=${size}-` },
		}),
	);
	expect(past.status).toBe(416);
	expect(past.headers.get("content-range")).toBe(`bytes */${size}`);
});

test("the demo captions describe signing in at better.giving", async () => {
	const captions = await get("/demo.vtt");
	expect(captions.status).toBe(200);
	expect(captions.headers.get("content-type")).toMatch(/text\/vtt/);
	const vtt = await captions.text();
	expect(vtt).toMatch(/^WEBVTT/);
	expect(vtt).toContain("Sign in at better.giving.");
	expect(vtt).toContain(
		"00:00:36.000 --> 00:00:44.000\nConnected. Publishing waits for an explicit yes.\n",
	);
	expect(vtt).not.toMatch(/own Better Giving site|donation site/);
});

test("the OpenAI challenge is 404 when the env var is unset", async () => {
	const res = await get("/.well-known/openai-apps-challenge");

	expect(res.status).toBe(404);
	expect(await res.text()).toBe("");
	expect(res.headers.get("cache-control")).toBe("no-store");
});

test("the OpenAI challenge returns the token as plain text and does not log it", async () => {
	const token = "openai-challenge-sentinel-9c4e";
	const lines = vi.spyOn(console, "log").mockImplementation(() => {});
	const errors = vi.spyOn(console, "error").mockImplementation(() => {});
	const served = createApp({
		env: { ...env, OPENAI_APPS_CHALLENGE: token },
		db,
		fetch: fakeDeployment().fetch,
		platformOrigin: PLATFORM_ORIGIN,
	});
	await warmUp(async (req) => served.request(req));

	const res = await served.request(
		new Request(`${BASE}/.well-known/openai-apps-challenge`),
	);

	expect(res.status).toBe(200);
	expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
	expect(await res.text()).toBe(token);
	expect(res.headers.get("cache-control")).toBe("no-store");
	const logged = [...lines.mock.calls, ...errors.mock.calls].flat().join("\n");
	expect(logged).not.toContain(token);
});

test("an unmatched page request gets the site's 404 page", async () => {
	const res = await call(
		new Request(`${BASE}/no/such/page`, { headers: { accept: "text/html" } }),
	);
	expect(res.status).toBe(404);
	expect(res.headers.get("content-type")).toContain("text/html");
	const html = await res.text();
	expect(html).toContain('<p class="ds-page-state-code">404</p>');
	expect(html).toContain('<h1 class="ds-page-state-title">Page not found</h1>');
	expect(html).toContain(`href="${BASE}/"`);
	expect(html).not.toContain("connect.better.giving/");
});

test("the 404 page forbids framing and carries the site pages' headers", async () => {
	const res = await call(
		new Request(`${BASE}/no/such/page`, { headers: { accept: "text/html" } }),
	);
	expect(res.headers.get("content-security-policy")).toBe(
		"frame-ancestors 'none'",
	);
	expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	expect(res.headers.get("cache-control")).toBe("no-cache");
});

// Hono runs a HEAD as its GET and drops the body, but the handler still sees "HEAD".
test("a HEAD for an unmatched page gets the 404 page's status and headers, no body", async () => {
	const res = await call(
		new Request(`${BASE}/no/such/page`, {
			method: "HEAD",
			headers: { accept: "text/html" },
		}),
	);
	expect(res.status).toBe(404);
	expect(res.headers.get("content-type")).toContain("text/html");
	expect(res.headers.get("content-security-policy")).toBe(
		"frame-ancestors 'none'",
	);
	expect(await res.text()).toBe("");
});

test.each([
	["a request that does not ask for html", "/no/such/page", "GET", "*/*"],
	["a POST", "/no/such/page", "POST", "text/html"],
	["the mcp path", "/mcp/nothing", "GET", "text/html"],
	["an api path", "/api/nothing", "GET", "text/html"],
	["a well-known path", "/.well-known/nothing", "GET", "text/html"],
	["the bare api path", "/api", "GET", "text/html"],
	["the mcp path with a trailing slash", "/mcp/", "GET", "text/html"],
	[
		"a font name the font route refuses",
		"/assets/fonts/nope.woff2",
		"GET",
		"*/*",
	],
])("answers a JSON 404 for %s", async (_label, path, method, accept) => {
	const res = await call(
		new Request(`${BASE}${path}`, { method, headers: { accept } }),
	);
	expect(res.status).toBe(404);
	expect(res.headers.get("content-type")).toContain("application/json");
	expect(await res.json()).toEqual({ error: "not_found" });
});

test.each([
	["GET", "/cron/sweep"],
	["POST", "/cron/sweep"],
	["GET", "/cron"],
	["POST", "/cron"],
])(
	"the removed sweep route answers 404 to %s %s, bearer or not",
	async (method, path) => {
		for (const headers of [
			{ accept: "*/*" },
			{ accept: "*/*", authorization: "Bearer any-secret-at-all" },
		]) {
			const res = await call(
				new Request(`${BASE}${path}`, { method, headers }),
			);
			expect(res.status).toBe(404);
		}
	},
);

// One URL answers HTML or JSON by Accept, so a cache keyed on the URL alone
// would replay the wrong body.
test.each([
	["the page", "text/html"],
	["the JSON", "*/*"],
])("the 404 varies on Accept when it sends %s", async (_label, accept) => {
	const res = await call(
		new Request(`${BASE}/no/such/page`, { headers: { accept } }),
	);
	expect(res.headers.get("vary")).toBe("Accept");
});

test("the JSON 404 carries the site pages' non-page headers", async () => {
	const res = await call(
		new Request(`${BASE}/mcp/nothing`, { headers: { accept: "*/*" } }),
	);
	expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	expect(res.headers.get("cache-control")).toBe("no-cache");
	expect(res.headers.get("content-security-policy")).toBeNull();
});

test("the JSON 404 under /connect keeps connect's CSP", async () => {
	const res = await call(
		new Request(`${BASE}/connect/nothing`, { headers: { accept: "*/*" } }),
	);
	expect(res.status).toBe(404);
	expect(await res.json()).toEqual({ error: "not_found" });
	expect(res.headers.get("x-content-type-options")).toBe("nosniff");
	expect(res.headers.get("cache-control")).toBe("no-cache");
	expect(res.headers.get("content-security-policy")).toBe(
		"frame-ancestors 'none'",
	);
});

// /connect has no 404 of its own: an unknown path under it gets the site's
// page, and connect's CSP is replaced by the page's, not doubled.
// A matched route's own c.notFound() (a refused font name) reaches the same
// handler. The service paths match whole segments only, so a sibling is a page.
test.each([
	["an unknown connect path", "/connect/nothing", "text/html"],
	[
		"a font name the font route refuses",
		"/assets/fonts/nope.woff2",
		"text/html",
	],
	["a sibling of the mcp path", "/mcpfoo", "text/html"],
	[
		"an Accept that lists html after json",
		"/no/such/page",
		"application/json, text/html",
	],
])("answers the site's 404 page for %s", async (_label, path, accept) => {
	const res = await call(
		new Request(`${BASE}${path}`, { headers: { accept } }),
	);
	expect(res.status).toBe(404);
	expect(res.headers.get("content-type")).toContain("text/html");
	expect(res.headers.get("content-security-policy")).toBe(
		"frame-ancestors 'none'",
	);
	expect(await res.text()).toContain(
		'<h1 class="ds-page-state-title">Page not found</h1>',
	);
});

test("the bare mcp path is the MCP endpoint, not a page, for a browser", async () => {
	const res = await call(
		new Request(`${BASE}/mcp`, { headers: { accept: "text/html" } }),
	);
	expect(res.status).toBe(401);
	expect(res.headers.get("content-type")).toContain("application/json");
});
