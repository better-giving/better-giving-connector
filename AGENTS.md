# better-giving-connector

Better Giving's connector for Claude, ChatGPT and Gemini: an MCP server at `/mcp` that turns each `/connector/v1` action of a Better Giving deployment into a tool, plus the OAuth connect flow those chat apps start.

Read .agents/rules/kru.md for Kru seats, skills, MCPs, and verify gates.

Production origin: `https://app.connect.better.giving` (a Cloudflare Worker, `cloudflare.config.ts`; a daily Cron Trigger, `17 3 * * *`, runs the sweep). `connect.better.giving` is a mail-only domain and must not be used as this service's host, in `PUBLIC_URL`, or in docs.

The repo is public. Secrets live only in the Worker's secrets or ignored `.env.*` files. `.gitignore` is what keeps them out of git; `.env.example` holds names only.

## Stack

Node 24 (`.nvmrc`; `engines` `^24.22.0`, the `cf` CLI's floor), pnpm 12.4.2 (`packageManager`; use no other package manager), TypeScript 7 (`tsc --noEmit`), Hono 4 with hono/jsx, `@modelcontextprotocol/server` 2, better-auth 1.7 (`oauth-provider` and `mcp`), Kysely and `@libsql/client` (Turso), zod 4, Biome 2 with GritQL plugins in `lint/`, Vitest 5, Vite 8 with `@cloudflare/vite-plugin` and the `cf` CLI (the Worker build and `cf dev`; never Wrangler), esbuild (the widget and stylesheet bundles), `@modelcontextprotocol/ext-apps` (the widgets' MCP Apps client), happy-dom (widget unit tests), playwright-core (widget screenshots only). Exact versions are pinned in `package.json` (`savePrefix: ""` in `pnpm-workspace.yaml`).

## Commands

Run from the repo root. These match `.github/workflows/ci.yml`:

- Install: `pnpm install --frozen-lockfile`
- Lint: `pnpm exec biome check .` (`pnpm lint` is the same check)
- Typecheck: `pnpm typecheck` (two `tsc --noEmit` projects: `tsconfig.json` for node code, `tsconfig.widgets.json` for `src/widgets/` and `test/fixtures/widget` with DOM types)
- Test: `pnpm test` (`vitest run`). Hermetic: in-memory libSQL and a fake deployment. No env and no network.
- Build: `pnpm build` (`cf build`: Vite builds the Worker into `.cloudflare/output/`; it needs no Cloudflare credentials)
- Design registry sync: `pnpm design:check` (`scripts/design-check.sh`; CI runs the same script). It fetches the registry's CLI into a temp directory and runs `node cli.mjs diff --check` from the repo root; it fails when a file under `src/widgets/registry/` differs from `bg-design.json`, and also when the fetch fails. Locally it fetches the newest CLI (`https://design.better.giving/registry/cli.mjs`). CI pins one: `BG_DESIGN_CLI_URL` (a versioned `/registry/cli/<version>/cli.mjs`) and `BG_DESIGN_CLI_SHA256` in `ci.yml`, and the script fails unless the download matches the hash; change the version in the URL and the hash together, from `cli` in the registry's `index.json`. Updates are manual: run the newest CLI's `update` from the repo root and open a PR.
- Worker-load: with no bindings, the built bundle must export `fetch` and `scheduled`, answer a request with the fail-closed env error and nothing else, and hold neither libSQL's native client nor `node:module`. The "worker bundle loads" step in `ci.yml` runs that check on `.cloudflare/output/v1/workers/default/bundle/index.js`.

Also:

- Format: `pnpm format <paths>` (paths are required; the script exits if you omit them)
- Worker dev: `pnpm exec cf dev` runs the Worker in the Workers runtime on a Vite dev server, reading `.env.local` for its bindings; the database there must be a remote `libsql:` URL, and `pnpm db:migrate` reads the same file, so while it names that URL a migrate runs against that remote database. `cf dev`'s Local Explorer (`/cdn-cgi/local/explorer`) triggers the cron.
- Dev: `pnpm dev` (a Node server, not the Worker; tsx watch; it tracks the `?css` entries (`site.css`, `connect.css`) as modules, and `--include` adds `src/widgets` and `src/pages`, whose files the `?widget` and `?css` bundles pull in outside node's module graph), with `.env.local` copied from `.env.example` (`TURSO_DATABASE_URL=file:local.db`, `PUBLIC_URL=http://localhost:3000`, and throwaway 32+ character secrets)
- Migrate: `pnpm db:migrate` against a local `file:` database
- Live check: `pnpm test:live` runs `test/live/*.live.ts` against a real deployment (`vitest.live.config.ts`; `LIVE_ORIGIN` and `LIVE_CODE` from the environment or an ignored `.env.live`). Not part of CI.
- ChatGPT package: `pnpm chatgpt:package` (`scripts/chatgpt-package.ts`; `test/chatgpt-package.test.ts` pins the entries' hashes)
- Page screenshots: `pnpm surface-shots [outDir]` writes every site and connect page from `createApp` (default `docs/surface-screenshots/after`; only `docs/surface-screenshots/` is gitignored). Not part of CI. playwright-core ships no browser; on a clean machine run `pnpm exec playwright-core install chromium` first.
- Widget screenshots: `pnpm widget-shots` writes `docs/widget-screenshots/` (gitignored). Not part of CI. playwright-core ships no browser; on a clean machine run `pnpm exec playwright-core install chromium` first.
- Widget preview: `pnpm preview:widgets` serves every widget state in the fake host on `http://localhost:4173` (`PORT` overrides; it listens on all interfaces), for a browser or a Sky app preview. `/` lists the states; `/<widget>/<state>?theme=light|dark&width=1440|375` shows one. It is a separate server (`scripts/widget-preview.ts`, `test/widget-host/preview.ts`), never mounted in `src/app.ts` (`test/widget-host/preview.test.ts` checks the service 404s its paths). Images show their stand-in only on an https page. Not part of CI.

Done means the CI checks above are all green: lint, typecheck, test, design registry sync (`pnpm design:check`), build, and worker-load.

## Layout and boundaries

Biome enforces the import walls:

- `src/mcp/`: the only place that imports `@modelcontextprotocol/*`. `/mcp` registers one tool per `/connector/v1` action.
- `src/auth/`: the only place that imports `better-auth` or `@better-auth/*`. OAuth sign-in for the chat apps, including dynamic client registration. Routes under `/api/auth/*`.
- `src/db/`: the only place that imports `@libsql/client`. Connection rows and the key cipher. `createDb` is the HTTP client, the only one the Worker bundle holds; `createLocalDb` (`local.ts`, libSQL's native client for `file:` and `:memory:`) is for dev, migrations and tests, and nothing the Worker imports reaches it. Schema changes are new numbered files in `migrations/`.
- `src/deployment/`: the `/connector/v1` client. It imports nothing from `src/db/`, `src/auth/`, or `src/mcp/`.
- `src/connect/`: the connect-flow pages, server-rendered with hono/jsx, mounted at `/connect`. `connect.css` is its stylesheet, light only.
- `src/site/`: the public pages; `site.css` is its stylesheet, and `page.tsx` sets the registry's `dark` class from the browser's scheme.
- `src/pages/`: what the served pages (site and connect) share: `fonts.ts` serves the registry's `fonts-core` faces at `/assets/fonts/*` and names the preloaded ones.
- `src/widgets/`: the MCP Apps widgets, browser code (`hono/jsx/dom`, DOM types) and the only place that imports `@modelcontextprotocol/ext-apps`. It imports nothing from `src/db/`, `src/auth/`, `src/mcp/`, `src/deployment/`, `src/connect/`, `src/site/`, `src/env.ts`, `src/log.ts`, or `src/secret.ts`; `src/format.ts` and `src/presets/` are the server files it shares, so they stay free of node and server imports. `src/widgets/html.ts` exposes each widget as one HTML document, which `src/mcp/` serves as a resource.
- `src/widgets/registry-ui.css`: imports the registry's `button-css`, `badge-css`, `card-css`, `field-css`, `checkbox-css`, `radio-css`, `radio-card-css`, `progress-css`, `select-css`, `switch-css`, `spinner-css`, `state-card-css`, `prose-css`, `table-css`, `image-css`, `sparkline-css`, `bare-icon-button-css`, `avatar-css`, `page-state-css`, `text-button-css`, `choice-chip-css`, `amount-chips-css` and `lead-css` (the `ds-` classes), imported by `ui/styles.css` and by both page stylesheets. It adds only the type sizes the surfaces' rules read and the touch height of buttons, choice chips, the inline select, the text button's hit area and the switch row. Token-only (`src/widgets/tokens.test.ts` checks it).
- `?widget`: `import html from "./x/index.tsx?widget"` is the entry bundled into a self-contained HTML string (`scripts/widget-html.mjs`). `import css from "./x.css?css"` is a page stylesheet bundled and minified into a string, its faces linked to `/assets/fonts/*` (`buildCss` in the same file). Three loaders resolve both queries, and the binary imports (`.mp4`, `.png`, `.woff2`) beside them: the Vite plugins in `scripts/vite-plugins.ts` (`vite.config.ts` for the Worker build, `vitest.config.ts` for tests), and the node hook `scripts/widget-hook.mjs`, which `scripts/binary-register.mjs` registers for tsx (`pnpm dev`, `pnpm widget-shots`).
- `src/presets/`: the campaign theme presets, shared by `src/mcp/` and `src/widgets/`.
- `src/format.ts`: money and date formatting in the reader's locale, shared by `src/mcp/` and `src/widgets/`.
- `src/log.ts`: the only place `console` is allowed. Each event is a closed set of fields (`kind`, and the fields that kind names). `errorName` is `err.name`, never a message.
- `src/index.ts` and `src/worker.ts`: the Worker entry exports `{ fetch, scheduled }`; `createWorker` reads bindings from the handler's `env` argument on first use (never `process.env` at import; `test/worker-entry.test.ts` checks it) and builds the app. `scheduled` runs `runSweep` (`src/cron.ts`: the 50 s sweep budget, the 30-day idle draft cleanup).
- `src/env.ts`: the only parse of the environment (`parseEnv(source, { allowFileUrl })`: zod, fails closed, names variables, never values; the Worker passes `allowFileUrl: false`, dev and tests `true`).
- `src/secret.ts`: `Secret` holds a deployment's connector key. Printing, interpolating, or serializing it yields `[redacted]`; only `reveal()` reads it.
- `plugin/` and `.claude-plugin/marketplace.json`: the Claude plugin (`/better-giving`) and the marketplace that lists it, installed straight from this repo's default branch; nothing in `src/` reads them. The skill's menu copies `PROMPTS` in `src/mcp/prompts.ts`, so change both together (`test/claude-plugin.test.ts`). `plugin.json` sets no `version`: a fixed one keeps installed copies on it until it is raised.
- `test/`: integration tests and the harness (`test/harness.ts`, `test/fake-deployment.ts`).
- `test/widget-host/`: a fake MCP Apps host and the widget state fixtures; the widget tests, `pnpm widget-shots` and `pnpm preview:widgets` mount widgets in it. Widget unit tests that need a DOM start with `// @vitest-environment happy-dom`.

A deployment is reached only through its `/connector/v1`. `better-giving-oss` owns and versions that contract. An older release answers with "update Better Giving". A refused key answers with "reconnect" and the row is dropped.

## Conventions

- Tabs, double quotes (Biome).
- No `@ts-ignore`, no focused tests, no floating promises (Biome).
- No `!!` or `Boolean()` coercion (`lint/no-coerce-boolean.grit`).
- No branching on stage or test env in `src/` (`lint/no-stage-branching.grit`): do not compare `NODE_ENV`, `VERCEL_ENV`, or `import.meta.env.MODE` to `"test"`, `"production"`, `"preview"`, or `"development"`. Inject the difference through config.
- `src/widgets/registry/` is the Better Giving design registry's `variables`, `fonts`, `fonts-core` and component items, copied by `bg-design` (`bg-design.json` records them). Never hand-edit it; take a new version with the CLI's `update`. `src/widgets/tokens.css` imports `variables` and the `fonts` item's `fonts.css` (`variables.css` ships no faces since registry 2.3.0); the bundles swap that import for `fonts-core.css` (`scripts/widget-html.mjs`).
- Do not hand-edit `pnpm-lock.yaml`. `allowBuilds` in `pnpm-workspace.yaml` stays off for esbuild and workerd; the install uses the prebuilt binaries.
- A new schema is a new numbered file in `migrations/`. A shipped migration is left as it was.
- **Browser Support:** Baseline Widely available

## Design system

- Components and tokens come from the Better Giving design registry (better-giving/design-system, served at https://design.better.giving/registry) through the `bg-design` CLI. `bg-design.json` at the repo root lists every copied item and its folder; those copied files are this repo's design system. Take values from them and never invent a token, color or variant.
- The doop canvas `_gTDOwL8my` (https://doop-justin.fly.dev/c/_gTDOwL8my) and its guidelines doc `better-giving-design-system` are a picture of the registry. When they disagree, the registry wins.
- A part the registry lacks is a registry gap for the design-system PM, not something to draw or build ad hoc.
- Contrast: the registry uses the official Radix 12-step scale and keeps each step's role (6–8 borders, with the focus ring on step 8 of Radix's focus-ring steps 7–8; 9–10 solid fills; 11–12 text), and judges contrast in APCA (Lc). Don't move a step, add a color or override a token to reach a WCAG contrast ratio, and decline review findings that ask for one. This covers text, non-text and focus indicators alike: never use or cite WCAG contrast ratios, including WCAG 1.4.3, 1.4.11 and 2.4.13. Report an APCA miss to this repo's PM, who files it as a registry gap for the design-system PM.

## Agent environments

An agent's environment gets test-only values, which today means no env values at all. No production secret, production Turso URL, or Turso token belongs in an agent environment or in the repo.

## Never

- Never deploy. No `cf deploy`, and no change that publishes this service.
- Never run migrations against production Turso yourself. Run `pnpm db:migrate` only against a local `file:` database. Production migrations ship through the main-branch build in Cloudflare Workers Builds, whose build command runs `pnpm run db:migrate` before `pnpm run build`: a new file in `migrations/` is applied when its pull request merges to `main`, and a failing migration fails that build. The runner (`src/db/migrate.ts`) applies each file inside one transaction and rolls it back on failure, so a file holds only statements that work inside a transaction: no `BEGIN`, `COMMIT`, `VACUUM` or `PRAGMA foreign_keys`. Keep each migration backward compatible with the code still live and with any deployment production can be rolled back to. No test or lint checks either rule.
- Never commit secrets. `.env*` stays ignored except `.env.example`.
- Never print keys or tokens. That includes a connection key, `BETTER_AUTH_SECRET`, `CONNECTION_KEY_SECRET`, and `TURSO_AUTH_TOKEN`. Env failures name the variable, never the value.
- Never add a tool that moves money. No charge, refund, or payout. `record_donation` only records a gift that was already received off the site.
- Never let a tool accept or return a connection key. The key is exchanged and stored inside the service, encrypted at rest with `CONNECTION_KEY_SECRET`. It is never logged, returned to a chat, or written into an error. Tool arguments and tool results never reach a log line. `test/no-leak.test.ts` checks this on every route and tool; never weaken that test.
- Never use `connect.better.giving` as this service's host. It is mail-only. The production origin is `https://app.connect.better.giving`.
- Never talk to a deployment by any path other than `/connector/v1`, with one exception: `set_campaign_photo` POSTs the photo to the upload page URL that `photos.upload_link` returned, and only when that URL's origin equals the connection's origin (`src/mcp/photo-upload.ts`).
- Never negate `.claude/skills` or `.claude/agents` in `.gitignore`.
