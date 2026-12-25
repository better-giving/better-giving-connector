/** @jsxImportSource hono/jsx/dom */
import { useEffect, useRef, useState } from "hono/jsx/dom";
import type { CampaignEditorData, Page } from "../model";
import { StatusBadge } from "../ui/badge";
import { Button } from "../ui/button";
import { callTool } from "../ui/tools";
import { useSession } from "../ui/widget";
import {
	hasValidContent,
	hasValidGoal,
	hasValidStory,
	hasValidTitle,
	PageFields,
} from "./fields";
import "./editor.css";

/** What a save sends of `page`: only the content edited since it was `loaded`, so a photo uploaded meanwhile isn't put back. Blocks go whole, as the site takes them. */
function edited(page: Page, loaded: Page): Page {
	if (page.pageKind !== "content" || loaded.pageKind !== "content") return page;
	const before = loaded.content;
	return {
		pageKind: "content",
		content: Object.fromEntries(
			Object.entries(page.content).filter(
				([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
			),
		),
	};
}

/** Whether `page` holds something to save: an edit typed and undone again leaves nothing. */
function differs(page: Page, from: Page): boolean {
	const rest = edited(page, from);
	return rest.pageKind === "content"
		? Object.keys(rest.content).length > 0
		: JSON.stringify(page) !== JSON.stringify(from);
}

export function CampaignEditor(props: { data: CampaignEditorData }) {
	const { host } = useSession();
	const [data, setData] = useState(props.data);
	const [page, setPage] = useState<Page>(props.data.page);
	// the page as last read or saved, and as the fields hold it now
	const loaded = useRef<Page>(props.data.page);
	const latest = useRef<Page>(props.data.page);
	const [dirty, setDirty] = useState(false);
	const [busy, setBusy] = useState<"save" | "publish" | "discard" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [status, setStatus] = useState("");

	useEffect(() => {
		void host.requestFullscreen();
	}, [host]);

	const { campaign } = data;
	const live = campaign.status === "published";
	const ended = campaign.status === "ended";
	// Standalone writes a live campaign's save through, so there is no draft to publish
	const savesAsDraft = live && data.draftsLiveEdits;
	const savedMessage = (saved: CampaignEditorData) => {
		if (savesAsDraft) return "Saved as a draft.";
		// a Standalone campaign can be unpublished elsewhere while it is open here
		if (data.draftsLiveEdits || saved.campaign.status !== "published")
			return "Saved.";
		return saved.holdsLiveEdits
			? "Saved. Donors see it once the campaign is published again."
			: "Saved. Donors see it now.";
	};

	const edit = (next: Page) => {
		latest.current = next;
		setPage(next);
		setDirty(differs(next, loaded.current));
		setStatus("");
	};
	const apply = (res: CampaignEditorData, message: string, sent: Page) => {
		setData(res);
		setStatus(message);
		// typed while the call ran: it stays in the fields, still unsaved
		if (latest.current !== sent) {
			loaded.current = sent;
			setDirty(differs(latest.current, sent));
			return;
		}
		loaded.current = res.page;
		latest.current = res.page;
		setPage(res.page);
		setDirty(false);
	};

	const save = async (): Promise<boolean> => {
		const sent = latest.current;
		setBusy("save");
		setError(null);
		const res = await callTool(host, "app_save_campaign_edit", {
			id: campaign.id,
			expectedVersion: campaign.version,
			page: edited(sent, loaded.current),
			draftRevision: data.draftRevision,
		});
		setBusy(null);
		if (!res.ok) {
			setError(res.error);
			return false;
		}
		apply(res.data, savedMessage(res.data), sent);
		return true;
	};

	const publish = async () => {
		if (dirty && !(await save())) return;
		// not `latest`: text typed during that save isn't in what goes live
		const sent = loaded.current;
		setBusy("publish");
		setError(null);
		const res = await callTool(host, "app_publish_campaign", {
			id: campaign.id,
		});
		// a refused publish may have sent a part, which moves the version a save must name
		const refreshed = await callTool(host, "app_get_campaign_editor", {
			id: campaign.id,
		});
		setBusy(null);
		const message = res.ok ? "Published." : "";
		if (!res.ok) setError(res.error);
		if (refreshed.ok) apply(refreshed.data, message, sent);
		else setStatus(message);
	};

	const discard = async () => {
		setBusy("discard");
		setError(null);
		const res = await callTool(host, "app_discard_campaign_draft", {
			id: campaign.id,
			draftRevision: data.draftRevision,
		});
		setBusy(null);
		if (!res.ok) {
			setError(res.error);
			return;
		}
		// whatever the fields hold goes, text typed during the call included
		apply(res.data, "Draft edits discarded.", latest.current);
	};

	const viewPage = (url: string) => {
		setError(null);
		host
			.openLink(url)
			.catch(() =>
				setError(
					`Couldn't open the page. It's at ${url} if you'd like to copy it.`,
				),
			);
	};

	const pageUrl = live ? campaign.url : null;
	const canSave =
		hasValidTitle(page) &&
		hasValidStory(page, data.page) &&
		hasValidGoal(page) &&
		hasValidContent(page);
	const savedLine = dirty ? "Unsaved changes" : "Saved";

	// fullscreen is the host's own surface; in the chat the editor needs an edge
	const inline = host.context().displayMode === "inline";

	return (
		<div class={inline ? "ds-card editor" : "editor"}>
			<header class="editor-head">
				<Button variant="secondary" onClick={() => void host.exitFullscreen()}>
					Close
				</Button>
				<h2 class="editor-title">{campaign.title}</h2>
				<StatusBadge status={campaign.status} />
				{data.pendingDraft && (
					<span class="ds-badge ds-badge-warning">Draft edits</span>
				)}
				<span class="editor-saved">{savedLine}</span>
				<span class="editor-actions">
					{pageUrl !== null && (
						<Button variant="secondary" onClick={() => viewPage(pageUrl)}>
							View page
						</Button>
					)}
					{data.pendingDraft && !ended && (
						<Button
							variant="secondary"
							busy={busy === "discard"}
							disabled={busy !== null}
							onClick={() => void discard()}
						>
							Discard draft edits
						</Button>
					)}
					{!ended && (
						<Button
							variant="secondary"
							busy={busy === "save"}
							disabled={busy !== null || !dirty || !canSave}
							onClick={() => void save()}
						>
							Save
						</Button>
					)}
					{(live ? savesAsDraft : !ended && !data.publishPicksFund) && (
						<Button
							variant="primary"
							busy={busy === "publish"}
							disabled={
								busy !== null ||
								!canSave ||
								(live && !dirty && !data.pendingDraft)
							}
							onClick={() => void publish()}
						>
							{live ? "Publish changes" : "Publish"}
						</Button>
					)}
				</span>
			</header>
			{data.publishPicksFund && (
				<p class="muted">
					Save your edits, then ask in the chat to publish. The first publish
					sets where the gifts go.
				</p>
			)}
			{ended && (
				<p class="muted">
					This campaign has ended, so its page can't be edited.
				</p>
			)}
			{error && (
				<p class="error-line" role="alert">
					{error}
				</p>
			)}
			<p class="ds-sr-only" role="status">
				{status}
			</p>
			<PageFields data={data} page={page} onChange={edit} />
		</div>
	);
}
