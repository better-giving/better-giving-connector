import { createClient } from "@libsql/client/sqlite3";
import type { Db } from "./index";

// A local file: or :memory: database through libSQL's native module. Node only
// (dev, migrations, tests, screenshots): nothing the Worker imports reaches
// this file.
export function createLocalDb(cfg: { url: string; authToken?: string }): Db {
	return createClient({ url: cfg.url, authToken: cfg.authToken });
}
