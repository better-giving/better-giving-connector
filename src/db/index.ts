import type { Client } from "@libsql/client";
import { createClient as createHttpClient } from "@libsql/client/http";

export type Db = Client;

// The pure-HTTP client, the only one the Worker bundle holds. A file: or
// :memory: database is `createLocalDb` (./local.ts), which dev, the migrate
// CLI and tests import; libSQL's native module stays out of this file.
export function createDb(cfg: { url: string; authToken?: string }): Db {
	return createHttpClient({ url: cfg.url, authToken: cfg.authToken });
}

export {
	type CampaignDraft,
	type CampaignDraftKey,
	type CampaignDrafts,
	type CampaignDraftWrite,
	campaignDrafts,
} from "./campaign-drafts";
export { type Connection, type Connections, connections } from "./connections";
export {
	ConnectionKeySecretMismatch,
	ConnectionKeyUnreadable,
} from "./key-cipher";
