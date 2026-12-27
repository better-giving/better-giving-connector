import { type ActionName, isActionName } from "./deployment";

// The only place this service writes a log line. Each line is built from the
// fields its kind names, so a field riding along on the event object never
// reaches it; a tool name outside the contract's actions is written as
// "unknown". `errorName` is the one free string: pass `err.name`, never a message.

/** The tools the connector answers itself, beside the contract's actions; a tool's log line names one or the other. */
export const LOCAL_TOOL_NAMES = [
	"get_profile",
	"discard_campaign_draft",
	"recommend_campaign_presets",
	"show_welcome",
	"show_campaign_create",
	"show_campaigns",
	"show_campaign_results",
	"open_campaign_editor",
	"show_photo",
	"set_campaign_photo",
	"app_create_campaign",
	"app_publish_campaign",
	"app_end_campaign",
	"app_get_campaign_editor",
	"app_save_campaign_edit",
	"app_discard_campaign_draft",
	"app_set_campaign_photo",
	"app_photo_upload_link",
] as const;
export type LocalToolName = (typeof LOCAL_TOOL_NAMES)[number];
type LoggedTool = ActionName | LocalToolName;

const toolName = (tool: string): LoggedTool | "unknown" =>
	isActionName(tool) || LOCAL_TOOL_NAMES.some((name) => name === tool)
		? (tool as LoggedTool)
		: "unknown";

export type ToolOutcome =
	| "ok"
	| "invalid_input"
	| "read_only"
	| "key_refused"
	| "moved"
	| "needs_update"
	| "rejected"
	| "replaced"
	| "unreachable"
	| "server_error"
	| "failed";

/** Where a connect request ended: GET /connect, the return's stages, or Cancel. */
export type ConnectStep =
	| "open"
	| "return"
	| "exchange"
	| "complete"
	| "cancel";

export type ConnectOutcome =
	| "ok"
	| "expired"
	| "needs_update"
	| "unreachable"
	| "denied"
	| "state_mismatch"
	| "issuer_mismatch"
	| "code_invalid"
	| "failed";

/** Why a chat app's token refresh was refused: OAuth's error code, or the cause behind an `invalid_grant`. */
const REFRESH_REFUSALS = [
	"unknown_token",
	"expired",
	"replaced_token",
	"revoked_token",
	"connection_ended",
	"invalid_client",
	"invalid_request",
	"invalid_scope",
	"invalid_target",
	"unauthorized_client",
	"other",
] as const;
export type RefreshRefusal = (typeof REFRESH_REFUSALS)[number];

/** `reason` when it is one of the names above, "other" for anything else. */
export const refreshRefusal = (reason: unknown): RefreshRefusal =>
	REFRESH_REFUSALS.find((name) => name === reason) ?? "other";

export type LogEvent =
	| { kind: "tool"; tool: LoggedTool; outcome: ToolOutcome; ms: number }
	// a successful call whose body its output schema refused, answered as text alone
	| { kind: "output_invalid"; tool: LoggedTool }
	| { kind: "connect"; step: ConnectStep; outcome: ConnectOutcome }
	| { kind: "refresh_refused"; reason: RefreshRefusal }
	| { kind: "sweep"; connections: number; drafts: number; ms: number }
	// `problems` is parseEnv's message: each bad variable and why, never a value
	| { kind: "env_invalid"; problems: string }
	| {
			kind: "error";
			where: "mcp" | "connect" | "auth" | "app" | "sweep" | "disconnect";
			errorName: string;
	  };

export function log(event: LogEvent): void {
	switch (event.kind) {
		case "tool": {
			const { kind, tool, outcome, ms } = event;
			console.log(JSON.stringify({ kind, tool: toolName(tool), outcome, ms }));
			return;
		}
		case "output_invalid": {
			const { kind, tool } = event;
			console.log(JSON.stringify({ kind, tool: toolName(tool) }));
			return;
		}
		case "connect": {
			const { kind, step, outcome } = event;
			console.log(JSON.stringify({ kind, step, outcome }));
			return;
		}
		case "refresh_refused": {
			const { kind, reason } = event;
			console.log(JSON.stringify({ kind, reason }));
			return;
		}
		case "sweep": {
			const { kind, connections, drafts, ms } = event;
			console.log(JSON.stringify({ kind, connections, drafts, ms }));
			return;
		}
		case "env_invalid": {
			const { kind, problems } = event;
			console.error(JSON.stringify({ kind, problems }));
			return;
		}
		case "error": {
			const { kind, where, errorName } = event;
			console.error(JSON.stringify({ kind, where, errorName }));
			return;
		}
	}
}
