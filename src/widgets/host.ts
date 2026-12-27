// The one place a widget meets its host. The MCP Apps `App` bridge is the
// source of every fact; ChatGPT's `window.openai` fills only what the bridge
// leaves out (widget state, fullscreen, file uploads, and any context field
// the bridge's host context lacks), so one bundle runs in Claude and ChatGPT.

import {
	App,
	applyHostStyleVariables,
	type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import { DEFAULT_LOCALE } from "../format";

type Transport = NonNullable<Parameters<App["connect"]>[0]>;
type CallToolResult = Awaited<ReturnType<App["callServerTool"]>>;

export type Theme = "light" | "dark";
export type DisplayMode = "inline" | "fullscreen" | "pip";

/** The subset of ChatGPT's `window.openai` this adapter reads. */
export interface OpenAiGlobals {
	theme?: Theme;
	locale?: string;
	displayMode?: DisplayMode;
	toolInput?: Record<string, unknown> | null;
	toolOutput?: unknown;
	widgetState?: unknown;
	setWidgetState?: (state: unknown) => unknown;
	requestDisplayMode?: (args: {
		mode: DisplayMode;
	}) => Promise<{ mode?: DisplayMode } | undefined>;
	openExternal?: (args: { href: string }) => unknown;
	sendFollowUpMessage?: (args: { prompt: string }) => Promise<unknown>;
	uploadFile?: (file: File) => Promise<{ fileId: string }>;
	getFileDownloadUrl?: (args: {
		fileId: string;
	}) => Promise<{ downloadUrl: string }>;
}

/** A tool's answer as a widget renders it: its structured data, or the sentence it failed with. */
export type ToolOutcome =
	| { ok: true; data: unknown; text: string }
	| { ok: false; error: string };

export interface HostContext {
	theme: Theme | undefined;
	locale: string;
	displayMode: DisplayMode;
	/** The host reports a touch device (or a mobile platform): controls grow to 44px. */
	touch: boolean;
}

export interface Host {
	/** The arguments of the tool call that opened this widget, once the host sends them. */
	toolInput(): Record<string, unknown> | undefined;
	/** The render tool's result, `undefined` until it arrives. */
	toolResult(): ToolOutcome | undefined;
	context(): HostContext;
	/** Called on every new tool input or result and every context change; returns the unsubscribe. */
	subscribe(listener: () => void): () => void;
	callTool(name: string, args?: Record<string, unknown>): Promise<ToolOutcome>;
	/**
	 * Posts `prompt` as the user's next chat message; rejects when the host
	 * refuses or can't. A host that hasn't answered in time is no refusal, as the
	 * person may still be reading its prompt, so that resolves.
	 */
	sendFollowUp(prompt: string): Promise<void>;
	/** Asks for fullscreen; resolves with the mode the host actually set. */
	requestFullscreen(): Promise<DisplayMode>;
	/** Asks to go back inline (the editor's Close); resolves with the mode the host actually set. */
	exitFullscreen(): Promise<DisplayMode>;
	/** Tells the host the document's size now (the bridge also does this on every resize). */
	reportSize(): void;
	/** Opens `url` outside the chat; rejects when the host refuses or nothing can open it. */
	openLink(url: string): Promise<void>;
	getState<T>(): T | undefined;
	setState(state: unknown): void;
	/** The host takes a file from the widget (ChatGPT's file APIs). */
	readonly canUploadFiles: boolean;
	/** Uploads `file` to the host; resolves with a URL the server can fetch it from. */
	uploadFile(file: File): Promise<{ fileId: string; downloadUrl: string }>;
	/** The host saves a file the widget hands it (MCP Apps `downloadFile`); a sandboxed view can't download one itself. */
	canDownloadFiles(): boolean;
	/** Hands `text` to the host as the file `name`; false when the host refused or the user cancelled. */
	downloadFile(file: {
		name: string;
		mimeType: string;
		text: string;
	}): Promise<boolean>;
}

// Shown when a call never reached a tool, so there is no tool sentence to show.
const UNREACHABLE =
	"Couldn't reach Better Giving just now. Try again in a moment.";

function outcomeOf(result: CallToolResult): ToolOutcome {
	const text = result.content
		.flatMap((block) => (block.type === "text" ? [block.text] : []))
		.join("\n");
	if (result.isError) return { ok: false, error: text || UNREACHABLE };
	return { ok: true, data: result.structuredContent, text };
}

// The host answers a save once its dialog closes. The SDK's 60 s default would
// report "not saved" to a person who took longer, while the host still saves.
const SAVE_DIALOG_TIMEOUT_MS = 10 * 60_000;

/** The SDK's own "Request timed out", raised after 60 s; its error class isn't exported to a widget. */
const isTimeout = (error: unknown) =>
	error instanceof Error && "code" in error && error.code === "REQUEST_TIMEOUT";

function canonicalLocale(tag: unknown): string | undefined {
	if (typeof tag !== "string") return undefined;
	try {
		return Intl.getCanonicalLocales(tag)[0];
	} catch {
		return undefined;
	}
}

const DARK_QUERY = "(prefers-color-scheme: dark)";
let followingBrowser = false;

/**
 * The registry's dark is the `dark` class on <html>. The host's theme sets it
 * (and `data-theme`, which says which the host chose); with no host theme the
 * class follows the browser, now and when the browser changes.
 */
function applyTheme(theme: Theme | undefined) {
	const root = document.documentElement;
	const browser = globalThis.matchMedia?.(DARK_QUERY);
	if (theme) root.dataset.theme = theme;
	else delete root.dataset.theme;
	root.classList.toggle(
		"dark",
		theme ? theme === "dark" : browser?.matches === true,
	);
	if (followingBrowser || !browser) return;
	followingBrowser = true;
	browser.addEventListener("change", () => {
		if (!root.dataset.theme) root.classList.toggle("dark", browser.matches);
	});
}

/** The edges the host may cover, as the lengths styles.css pads the body by. */
function applySafeArea(insets: McpUiHostContext["safeAreaInsets"]) {
	for (const side of ["top", "right", "bottom", "left"] as const)
		document.documentElement.style.setProperty(
			`--safe-${side}`,
			`${insets?.[side] ?? 0}px`,
		);
}

function currentOpenAi(): OpenAiGlobals | undefined {
	const openai = (globalThis as { openai?: OpenAiGlobals }).openai;
	return typeof openai === "object" && openai !== null ? openai : undefined;
}

export async function connectHost(
	options: {
		/** Defaults to postMessage with the parent frame. */
		transport?: Transport;
		/** Defaults to `window.openai` when the page has one. */
		openai?: OpenAiGlobals;
	} = {},
): Promise<Host> {
	const openai = options.openai ?? currentOpenAi();
	// MCP Apps has a view declare the display modes it supports, and a host
	// keeps it out of the others. Every host but ChatGPT gets the list (Claude,
	// given none, assumes both); ChatGPT's host reads the bridge as it did
	// before.
	const app = new App(
		{ name: "better-giving-widget", version: "1.0.0" },
		openai ? {} : { availableDisplayModes: ["inline", "fullscreen"] },
	);
	const listeners = new Set<() => void>();
	const notify = () => {
		for (const listener of listeners) listener();
	};

	let input: Record<string, unknown> | undefined =
		openai?.toolInput ?? undefined;
	let result: ToolOutcome | undefined =
		openai?.toolOutput == null
			? undefined
			: { ok: true, data: openai.toolOutput, text: "" };
	// mirrors what this view last set, so a read never waits on the host's echo
	let state: unknown = openai?.widgetState;

	const bridgeContext = (): McpUiHostContext => app.getHostContext() ?? {};
	const context = (): HostContext => {
		const ctx = bridgeContext();
		return {
			theme: ctx.theme ?? openai?.theme,
			locale:
				canonicalLocale(ctx.locale) ??
				canonicalLocale(openai?.locale) ??
				DEFAULT_LOCALE,
			displayMode: ctx.displayMode ?? openai?.displayMode ?? "inline",
			touch:
				ctx.deviceCapabilities?.touch === true || ctx.platform === "mobile",
		};
	};
	const applyContext = () => {
		applyTheme(context().theme);
		const variables = bridgeContext().styles?.variables;
		if (variables) applyHostStyleVariables(variables);
		applySafeArea(bridgeContext().safeAreaInsets);
	};

	app.addEventListener("toolinput", (params) => {
		input = params.arguments;
		notify();
	});
	app.addEventListener("toolresult", (params) => {
		result = outcomeOf(params);
		notify();
	});
	app.addEventListener("hostcontextchanged", () => {
		applyContext();
		notify();
	});
	if (openai) {
		globalThis.addEventListener?.("openai:set_globals", () => {
			if (result === undefined && openai.toolOutput != null) {
				result = { ok: true, data: openai.toolOutput, text: "" };
			}
			applyContext();
			notify();
		});
	}

	// until the host answers, the document follows the browser
	applyTheme(undefined);
	await app.connect(options.transport);
	applyContext();

	return {
		toolInput: () => input,
		toolResult: () => result,
		context,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		async callTool(name, args = {}) {
			try {
				return outcomeOf(await app.callServerTool({ name, arguments: args }));
			} catch {
				return { ok: false, error: UNREACHABLE };
			}
		},
		async sendFollowUp(prompt) {
			if (app.getHostCapabilities()?.message) {
				const sent = await app
					.sendMessage({
						role: "user",
						content: [{ type: "text", text: prompt }],
					})
					.catch((error: unknown) => {
						if (isTimeout(error)) return { isError: false };
						throw error;
					});
				if (sent.isError) throw new Error("the host refused the message");
			} else if (openai?.sendFollowUpMessage) {
				await openai.sendFollowUpMessage({ prompt });
			} else {
				throw new Error("this host takes no messages");
			}
		},
		async requestFullscreen() {
			const ctx = bridgeContext();
			if (ctx.availableDisplayModes?.includes("fullscreen")) {
				return (await app.requestDisplayMode({ mode: "fullscreen" })).mode;
			}
			if (openai?.requestDisplayMode) {
				const set = await openai.requestDisplayMode({ mode: "fullscreen" });
				return set?.mode ?? "fullscreen";
			}
			return context().displayMode;
		},
		async exitFullscreen() {
			const ctx = bridgeContext();
			if (ctx.availableDisplayModes?.includes("inline")) {
				return (await app.requestDisplayMode({ mode: "inline" })).mode;
			}
			if (openai?.requestDisplayMode) {
				const set = await openai.requestDisplayMode({ mode: "inline" });
				return set?.mode ?? "inline";
			}
			return context().displayMode;
		},
		reportSize() {
			const root = document.documentElement;
			app
				.sendSizeChanged({
					width: Math.ceil(root.getBoundingClientRect().width),
					height: Math.ceil(root.scrollHeight),
				})
				// the bridge re-reports on the next resize; a lost one changes nothing
				.catch(() => {});
		},
		async openLink(url) {
			if (app.getHostCapabilities()?.openLinks) {
				const opened = await app.openLink({ url });
				if (opened.isError) throw new Error("the host refused the link");
			} else if (openai?.openExternal) {
				openai.openExternal({ href: url });
			} else if (typeof globalThis.open === "function") {
				// null with noopener whether or not a window opened, so it can't be checked
				globalThis.open(url, "_blank", "noopener");
			} else {
				throw new Error("this host opens no links");
			}
		},
		getState<T>() {
			return state as T | undefined;
		},
		setState(next) {
			state = next;
			if (openai?.setWidgetState) {
				// ChatGPT keeps it for the next render; this view already holds it
				Promise.resolve(openai.setWidgetState(next)).catch(() => {});
			}
		},
		canDownloadFiles: () =>
			app.getHostCapabilities()?.downloadFile !== undefined,
		async downloadFile({ name, mimeType, text }) {
			const sent = await app.downloadFile(
				{
					contents: [
						{
							type: "resource",
							resource: { uri: `file:///${name}`, mimeType, text },
						},
					],
				},
				{ timeout: SAVE_DIALOG_TIMEOUT_MS },
			);
			return sent.isError !== true;
		},
		canUploadFiles:
			typeof openai?.uploadFile === "function" &&
			typeof openai.getFileDownloadUrl === "function",
		async uploadFile(file) {
			if (!openai?.uploadFile || !openai.getFileDownloadUrl) {
				throw new Error("this host takes no file uploads");
			}
			const { fileId } = await openai.uploadFile(file);
			const { downloadUrl } = await openai.getFileDownloadUrl({ fileId });
			return { fileId, downloadUrl };
		},
	};
}
