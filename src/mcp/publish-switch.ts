import {
	DeploymentFailed,
	DeploymentRejected,
	NeedsUpdate,
	Unreachable,
} from "../deployment";
import { isLive, readCampaign } from "./campaign-drafts";
import { type Body, isBody } from "./read-pages";
import type { LocalAnswer, LocalCall } from "./spec";
import { ToolRefusal } from "./spec";

// Standalone's publish comes in two kinds, and hello doesn't tell them apart.
// A site with the publish switch keeps one version of a page and takes
// `{ published }`, on or off. An older one keeps a draft beside the published
// page, takes an optional `gifts_go_to`, and ignores any other key: sent
// `{ published: false }`, it publishes. So a site is only sent what it is
// known to read, and one that can't be told is sent nothing.

export type PublishModel = "switch" | "versions" | "unknown";

type SiteCall = Pick<LocalCall, "connection" | "client">;

const gaveNoAnswer = (error: unknown) =>
	error instanceof Unreachable || error instanceof DeploymentFailed;

/** Whether the content catalog says how the site publishes, or null when it gave no clear answer. */
async function saysHowItPublishes(call: SiteCall): Promise<boolean | null> {
	try {
		const { body } = await call.client.call(
			call.connection,
			"content.catalog",
			{},
		);
		return isBody(body) ? isBody(body.publishing) : null;
	} catch (error) {
		// a site that edits pages as blocks has no content catalog
		if (error instanceof NeedsUpdate) return false;
		if (gaveNoAnswer(error) || error instanceof DeploymentRejected) return null;
		throw error;
	}
}

/**
 * How a Standalone site publishes `campaign`, as read from it just now. Each
 * kind carries a mark of its own: the catalog's `publishing` entry, or the
 * campaign's `has_unpublished_changes`. Neither, or both, is `unknown`; a
 * missing mark alone never makes a site either kind.
 */
export async function publishModel(
	call: SiteCall,
	campaign: Body,
): Promise<PublishModel> {
	const says = await saysHowItPublishes(call);
	const keepsVersions = typeof campaign.has_unpublished_changes === "boolean";
	if (says === null || says === keepsVersions) return "unknown";
	return says ? "switch" : "versions";
}

const cannotTell = (org: string, published: boolean) => {
	const text = `Nothing was changed: ${org}'s Better Giving site didn't show how it ${published ? "publishes" : "unpublishes"} campaigns, so no request to ${published ? "publish" : "unpublish"} was sent. Try again in a moment.`;
	return new ToolRefusal("unreachable", text);
};

const cannotUnpublish = (org: string) => {
	const text = `Nothing was changed: ${org}'s Better Giving site can't unpublish a campaign from here until the site is updated.`;
	return new ToolRefusal("needs_update", text);
};

/** The campaign and how its site publishes, read just now; a throw before any write where it can't be done. */
async function readSite(call: SiteCall, id: string, published: boolean) {
	const org = call.connection.orgName;
	const campaign = await readCampaign(call, id).catch((error: unknown) => {
		throw gaveNoAnswer(error) ? cannotTell(org, published) : error;
	});
	const model = await publishModel(call, campaign);
	if (model === "unknown") throw cannotTell(org, published);
	if (model === "versions" && !published) throw cannotUnpublish(org);
	return { campaign, model };
}

/** Standalone's publish_campaign: what is sent takes the shape its site reads. */
export async function composePublishSwitch(
	call: LocalCall,
): Promise<LocalAnswer> {
	const { gifts_go_to: giftsGoTo } = call.input;
	const id = String(call.input.id);
	const published = call.input.published !== false;
	const { model } = await readSite(call, id, published);
	const { body } = await call.client.call(
		call.connection,
		"campaigns.publish",
		model === "switch"
			? { id, published }
			: { id, ...(giftsGoTo !== undefined && { gifts_go_to: giftsGoTo }) },
	);
	const lines = [`From ${call.connection.orgName}'s Better Giving site:`];
	if (model === "switch" && giftsGoTo !== undefined) {
		lines.push(
			"gifts_go_to was not applied: this site doesn't take it when a campaign is published, so where the gifts go is unchanged. Tell the operator.",
		);
	}
	lines.push(JSON.stringify(body));
	return { text: lines.join("\n"), structured: isBody(body) ? body : {} };
}

const CARD_OUTDATED =
	"Nothing was published: this card is out of date, and where the gifts go is no longer chosen here. Ask to see the campaign again, then publish it from the new card.";

/** The same from a card's button on Standalone. */
export async function publishFromCard(
	call: SiteCall,
	id: string,
	{
		published,
		giftsGoTo,
	}: { published: boolean; giftsGoTo: string | null | undefined },
): Promise<void> {
	const { campaign, model } = await readSite(call, id, published);
	if (model === "switch") {
		if (typeof giftsGoTo === "string")
			throw new ToolRefusal("rejected", CARD_OUTDATED);
		await call.client.call(call.connection, "campaigns.publish", {
			id,
			published,
		});
		return;
	}
	// it takes gifts_go_to at the first publish alone, and this one is live
	if (isLive(campaign)) return;
	await call.client.call(
		call.connection,
		"campaigns.publish",
		publishInput(id, campaign, giftsGoTo),
	);
}

const FUND_NOT_ASKED =
	"Nothing was published: ask in the chat to publish this campaign, so you can choose where the gifts go.";
const ENDED = "Nothing was published: this campaign has ended.";

/**
 * What a card's publish of a campaign that isn't live sends to a site that
 * sets where the gifts go at the first publish. Refused when the campaign has
 * ended, which an older Standalone site sent no gifts_go_to would put live
 * again, and when the card didn't ask where the gifts go.
 */
export function publishInput(
	id: string,
	campaign: Body,
	giftsGoTo: string | null | undefined,
): Body {
	if (campaign.status === "ended") throw new ToolRefusal("rejected", ENDED);
	if (giftsGoTo === undefined)
		throw new ToolRefusal("rejected", FUND_NOT_ASKED);
	return { id, gifts_go_to: giftsGoTo };
}
