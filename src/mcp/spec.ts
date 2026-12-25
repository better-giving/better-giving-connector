import type { z } from "zod";
import type { CampaignDrafts } from "../db";
import type { ActionName, DeploymentClient } from "../deployment";
import type { LocalToolName, ToolOutcome } from "../log";
import type { ToolConnection } from "./run-tool";

/** A tool's hints, every one stated: a client reads a missing hint as its riskiest default. */
export type Hints = {
	readOnlyHint: boolean;
	destructiveHint: boolean;
	idempotentHint: boolean;
	openWorldHint: boolean;
};

/** A tool's `_meta`: ChatGPT's status lines while it runs and once it has, at most 64 characters each. */
export type ToolMeta = {
	"openai/toolInvocation/invoking": string;
	"openai/toolInvocation/invoked": string;
} & Record<string, unknown>;

export const statusLines = (invoking: string, invoked: string): ToolMeta => ({
	"openai/toolInvocation/invoking": invoking,
	"openai/toolInvocation/invoked": invoked,
});

/** What a summary line reads beside the body: the reader's locale, the call's arguments, whether a keyed write replayed, and whether the site is Platform. */
export type SummaryContext = {
	locale: string;
	input: Record<string, unknown>;
	replayed: boolean;
	platform: boolean;
};

/**
 * A tool's structured result: the schema its `structuredContent` is listed
 * and checked against, and the one-line summary of a body that schema
 * accepted. A tool whose text is its own summary has none.
 */
export type ToolOutput = {
	schema: z.ZodObject;
	summary?: (body: Record<string, unknown>, cx: SummaryContext) => string;
};

type Common = {
	title: string;
	description: string;
	input: z.ZodObject;
	output: ToolOutput;
	annotations: Hints;
	_meta: ToolMeta;
	/** Offered on Platform connections alone. An action tool is offered too where the connection's `actions` name its action, as for a nonprofit whose own site Platform hosts. */
	platformOnly?: true;
};

/** A tool that runs one `/connector/v1` action. */
export type ActionSpec<Tool extends string = string> = Common & {
	tool: Tool;
	action: ActionName;
	/** A write's read tool: what shows whether it went through when its answer was lost. */
	checkWith?: NoInfer<Tool>;
	/**
	 * Answers the call in place of the plain action when it returns an answer,
	 * composing actions and the connector's own store; null runs the action as
	 * usual. A throw is worded as this tool's own failure is.
	 */
	compose?: (call: LocalCall) => Promise<LocalAnswer | null>;
	/**
	 * What the tool's own card shows of a call that went through, sent in the
	 * structured result as `card`. Set only where the chat app shows cards;
	 * a failure to read it leaves the answer as it is, without one.
	 */
	card?: (
		call: LocalCall,
		structured: Record<string, unknown>,
	) => Promise<Record<string, unknown>>;
	/** Rewrites the deployment's body before it is answered. */
	shape?: (
		body: unknown,
		cx: { publicOrigin: string; logoSecret: string },
	) => unknown;
};

/** What a local tool answers: the text the chat reads, and the structured result beside it. */
export type LocalAnswer = {
	text: string;
	structured: Record<string, unknown>;
	/** A keyed write the site answered as a replay of an earlier call. */
	replayed?: boolean;
};

export type LocalCall = {
	connection: ToolConnection;
	locale: string;
	input: Record<string, unknown>;
	client: Pick<DeploymentClient, "call">;
	drafts: CampaignDrafts;
	publicOrigin: string;
	fetch: typeof fetch;
};

/**
 * A refusal a composed tool words itself: answered as an error with `text`,
 * or with `cardText` to a card's button where one is given, logged under
 * `outcome`.
 */
export class ToolRefusal extends Error {
	override readonly name = "ToolRefusal";
	constructor(
		readonly outcome: ToolOutcome,
		readonly text: string,
		readonly cardText?: string,
	) {
		super("The tool refused the call.");
	}
}

/**
 * A tool the connector answers itself, or composes from actions. It is
 * offered only where the deployment serves every action it `needs`; a throw
 * from `client.call` is worded as an action tool's failure is.
 */
export type LocalSpec = Common & {
	tool: LocalToolName;
	needs: readonly ActionName[];
	/** The description a Standalone connection lists, where the tool behaves otherwise there. */
	standaloneDescription?: string;
	/** Its `_meta` there, where the status lines differ too. */
	standaloneMeta?: ToolMeta;
	checkWith?: string;
	run(call: LocalCall): Promise<LocalAnswer>;
};

export type ToolSpec = ActionSpec | LocalSpec;

export const isActionSpec = (spec: ToolSpec): spec is ActionSpec =>
	"action" in spec;

/** The name a tool's log line carries: its action, or a local tool's own name. */
export const loggedName = (spec: ToolSpec): ActionName | LocalToolName =>
	isActionSpec(spec) ? spec.action : spec.tool;

/** A tool only a widget's buttons call (`ui.visibility: ["app"]`): the model never sees it. */
export function isAppOnly(spec: ToolSpec): boolean {
	const ui = spec._meta.ui as { visibility?: readonly string[] } | undefined;
	return ui?.visibility?.length === 1 && ui.visibility[0] === "app";
}
