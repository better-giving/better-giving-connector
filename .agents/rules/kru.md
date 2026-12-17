<!-- kru v0.287.0 · derived 2026-12-17 · `skills/setup/SKILL.md` to re-derive -->
## Team

Load **`skills/lead/SKILL.md`** before building, reviewing, or dispatching a seat — it carries how the
team works.

One package at the repo root; seats and versions are read from `package.json`:

- **api** → `kru:hono-builder` — `src/app.ts`, `src/cron.ts`, `src/dev.ts`, `src/env.ts`, `src/log.ts`, `src/logo.ts`, `src/secret.ts`, `src/format.ts` and the `.test.ts` files beside them, `src/presets/`, the route modules `src/connect/index.tsx` (signed cookies, `csrf`, the login exchange) and `src/site/index.tsx` (the public pages' routes, the icon and demo routes, the OpenAI apps challenge) and the files its icon and demo routes serve (`src/site/icon.ts`, `src/site/demo.mp4`), `src/mcp/`, `src/deployment/`, and the `test/` harness and integration tests (remaining files directly in `test/`, plus `test/live/`) ← hono 4.13.13, `@modelcontextprotocol/server` 2.2.0
- **auth** → `kru:better-auth-specialist` — `src/auth/` ← better-auth 1.7.7, `@better-auth/cimd` 1.7.7, `@better-auth/mcp` 1.7.7, `@better-auth/oauth-provider` 1.7.7
- **data** → `kru:turso-specialist` — `src/db/` and `migrations/` ← `@libsql/client` 0.18.0, kysely 0.29.6
- **platform** → `kru:cloudflare-builder` — `cloudflare.config.ts`, `vite.config.ts`, `src/index.ts`, `src/worker.ts`, `test/worker.test.ts`, `test/worker-entry.test.ts`, `.env.example`, `.gitignore`, `.gitattributes`, `.github/workflows/` (`ci.yml`, `bg-design-update.yml`), Worker bindings and secrets, the `app.connect.better.giving` origin and daily Cron Trigger (`17 3 * * *`) ← `cf` 1.1.0, `@cloudflare/vite-plugin` 2.0.3, `cloudflare.config.ts`, `AGENTS.md`
- **tooling** → `kru:toolchain-engineer` — `package.json` scripts, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.nvmrc`, `biome.json`, `lint/`, `test/lint-rules.test.ts`, `test/widget-loader.test.ts`, `tsconfig.json`, `tsconfig.widgets.json`, `vitest.config.ts`, `vitest.live.config.ts`, the build and loader scripts in `scripts/` (`vite-plugins.ts`, `widget-html.mjs`, `widget-hook.mjs`, `binary-hook.mjs`, `binary-register.mjs`, `design-check.sh`) and their type declarations (`scripts/widget-html.d.mts`, `src/widgets.d.ts`, `src/binary.d.ts`) ← `@biomejs/biome` 2.5.15, typescript 7.0.2, pnpm 12.4.2, node 24 (`.nvmrc`), vite 8.4.2, esbuild 0.28.2
- **ui** → `kru:hono-ui-builder` — `src/widgets/`, `bg-design.json`, `test/widget-host/`, `test/fixtures/widget/`, `scripts/widget-shots.ts`, `scripts/surface-shots.ts`, `scripts/widget-preview.ts`, and the server-rendered pages: `src/connect/page.tsx`, `src/connect/connect.css`, `src/connect/assets/`, `src/pages/`, and `src/site/` (excluding the route, icon, and demo files owned by `api`) ← hono 4.13.13, `@modelcontextprotocol/ext-apps` 2.0.4, `jsxImportSource` `hono/jsx` (`tsconfig.json`) and `hono/jsx/dom` (`tsconfig.widgets.json`)
- **package** → `kru:node-developer` — `scripts/chatgpt-package.ts`, `test/chatgpt-package.test.ts`, and `assets/chatgpt/` (the ChatGPT app package `pnpm chatgpt:package` writes) ← `package.json` scripts
- **uncovered** → `.cursor/` (holds the `verify-better-giving-connector` skill, `features/`, and `scripts/`), `AGENTS.md`, `LICENSE`
- **skills** → `kru:vitest`, `kru:zod` — vitest 5.0.3, zod 4.6.5
- **screens** → the site and connect pages and the widgets are UI; they take the registry (`AGENTS.md` → `## Design system`)
- **verify** → `.agents/skills/verify/`, before each commit
- **mcp** → Cloudflare (live Worker state and docs), Turso (live Cloud database state), Better Auth docs ← required by seats (`SOURCES.md`); wire per harness

A slice reaching a stack no seat above covers is a question for the user, naming the seat it would
need — never a nearby seat pressed into the gap.
