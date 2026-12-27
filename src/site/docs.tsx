import type { LocalToolName } from "../log";
import { ACTIONS, type ToolName } from "../mcp/actions";
import { LOCAL_TOOLS } from "../mcp/local";
import { EndConnection } from "./end-connection";
import { Page } from "./page";

const TOOL_CLASSES = ["Read", "Write", "Sensitive write"] as const;
type ToolClass = (typeof TOOL_CLASSES)[number];
type ToolDoc = { class: ToolClass; effects: string; errors?: string[] };

const CHANGED_SINCE_READ =
	"Nothing is saved if the campaign changed since it was read. Read it again and retry.";
const ENDED =
	"Nothing is saved if the campaign has ended. An ended campaign stays ended.";

// Keyed by every tool name, so a tool added to ACTIONS fails the type check
// until it is documented here. The errors are the tool's own; every tool can
// also return the ones under "Errors any tool can return".
const TOOL_DOCS: Record<ToolName, ToolDoc> = {
	list_campaigns: { class: "Read", effects: "None." },
	get_campaign: { class: "Read", effects: "None." },
	create_campaign: {
		class: "Write",
		effects:
			"Creates a draft campaign, with a goal, end date, and starter story when you give a goal and an end date. Donors cannot see it until it is published. The same title sent again makes no second campaign; it only fills in what that draft still lacks.",
	},
	update_campaign_blocks: {
		class: "Sensitive write",
		effects:
			"Replaces the content of a campaign's page. On a live campaign, donors see the change right away or, on some accounts, once it is published.",
		errors: [
			CHANGED_SINCE_READ,
			ENDED,
			"Nothing is saved if the cover photo was not uploaded for this campaign. Make an upload link first.",
			"Not offered on this account any more. Use update_campaign_content instead.",
		],
	},
	update_campaign_content: {
		class: "Sensitive write",
		effects:
			"Changes the parts of a campaign's page you send. On a live campaign, donors see the change right away or, on some accounts, once it is published.",
	},
	update_campaign_settings: {
		class: "Sensitive write",
		effects:
			"Changes a campaign's goal, end date, time zone, or share message. On a live campaign, donors see the change right away or, on some accounts, once it is published.",
		errors: [CHANGED_SINCE_READ, ENDED],
	},
	publish_campaign: {
		class: "Sensitive write",
		effects:
			"Puts a campaign live at its public link. On some accounts it can also take a live campaign down, so donors can't see it until you publish it again. On others, the first publish sets where the gifts go: a program, or the general fund.",
		errors: [
			CHANGED_SINCE_READ,
			ENDED,
			"Where a live campaign's gifts go can't be changed here. Change it in the Better Giving dashboard.",
			"Nothing changes if you ask to unpublish on an account that can't do it from here yet.",
		],
	},
	end_campaign: {
		class: "Sensitive write",
		effects: "Ends a campaign for good. It stops taking gifts.",
	},
	get_donation_page: { class: "Read", effects: "None." },
	update_donation_page_blocks: {
		class: "Sensitive write",
		effects: "Replaces the content of the main donation page that donors see.",
		errors: [
			"Not offered on this account any more. Use update_donation_page_content instead.",
		],
	},
	update_donation_page_content: {
		class: "Sensitive write",
		effects:
			"Changes the donation page's heading. Donors see it right away or, on some accounts, once you publish the page in the Better Giving dashboard.",
	},
	reset_donation_page: {
		class: "Sensitive write",
		effects:
			"Puts the main donation page back to its default content and discards what is there now. Donors see it right away.",
	},
	get_block_catalog: {
		class: "Read",
		effects: "None.",
		errors: [
			"Not offered on this account any more. Use get_content_catalog instead.",
		],
	},
	get_content_catalog: { class: "Read", effects: "None." },
	list_forms: { class: "Read", effects: "None." },
	get_form: { class: "Read", effects: "None." },
	create_form: {
		class: "Write",
		effects: "Creates a donation form. Each call makes a new form.",
		errors: [
			"The site is still working on this request. Wait, then check the list of forms before trying again.",
			"Nothing is made if the site matched this request to a different one. Check the list of forms, then try again if it is still needed.",
		],
	},
	update_form: {
		class: "Write",
		effects:
			"Changes the fields you send on a donation form. On a live form, a change donors would see waits for your yes.",
		errors: [
			"Nothing is saved if the form changed since it was read. Read it again and retry.",
			"Nothing is saved on a live form until you confirm a change donors would see.",
		],
	},
	get_results: { class: "Read", effects: "None." },
	list_donations: { class: "Read", effects: "None." },
	list_donors: { class: "Read", effects: "None." },
	get_donor: { class: "Read", effects: "None." },
	list_recurring_gifts: { class: "Read", effects: "None." },
	record_donation: {
		class: "Write",
		effects:
			"Records a gift already received in cash or by check, so it counts in totals and the donor's history. It moves no money. The same details again record nothing new.",
	},
	create_photo_upload_link: {
		class: "Sensitive write",
		effects:
			"Makes a short-lived, single-use link to add a photo. Nothing changes until you upload a photo there. The photo then becomes the cover, goes beside it, or replaces one, and on a live campaign donors see it right away.",
		errors: [ENDED],
	},
	list_nonprofits: { class: "Read", effects: "None." },
};

const CARD = "Opens a card in the chat. Changes nothing.";
const CARD_BUTTON = "Called by a button on a card, not by your AI assistant.";

// The connector's own tools, keyed by name for the same reason.
const LOCAL_DOCS: Record<LocalToolName, ToolDoc> = {
	get_profile: { class: "Read", effects: "None." },
	recommend_campaign_presets: { class: "Read", effects: "None." },
	discard_campaign_draft: {
		class: "Sensitive write",
		effects:
			"Throws away saved edits to a live campaign that were not published. Donors never saw them.",
	},
	show_welcome: { class: "Read", effects: CARD },
	show_campaign_create: { class: "Read", effects: CARD },
	show_campaigns: { class: "Read", effects: CARD },
	show_campaign_results: { class: "Read", effects: CARD },
	open_campaign_editor: { class: "Read", effects: CARD },
	show_photo: { class: "Read", effects: CARD },
	set_campaign_photo: {
		class: "Sensitive write",
		effects:
			"Sets a campaign's cover from a photo you dropped into the chat (a JPEG, PNG or WebP image). If it cannot, it returns a single-use upload link instead. On a live campaign donors see the new cover right away.",
		errors: [ENDED],
	},
	app_create_campaign: {
		class: "Write",
		effects: `Creates a draft campaign from a preset. ${CARD_BUTTON}`,
	},
	app_publish_campaign: {
		class: "Sensitive write",
		effects: `Publishes a campaign. When the campaign is already live, it takes the campaign down after the card's confirmation, or sends its saved edits live, depending on the account. ${CARD_BUTTON}`,
	},
	app_end_campaign: {
		class: "Sensitive write",
		effects: `Ends a campaign for good, after the card's confirmation. ${CARD_BUTTON}`,
	},
	app_get_campaign_editor: {
		class: "Read",
		effects: `None. ${CARD_BUTTON}`,
	},
	app_save_campaign_edit: {
		class: "Sensitive write",
		effects: `Saves an editor change. On a live campaign, donors see it right away or, on some accounts, once it is published. ${CARD_BUTTON}`,
	},
	app_discard_campaign_draft: {
		class: "Sensitive write",
		effects: `Throws away a live campaign's unpublished edits. ${CARD_BUTTON}`,
	},
	app_set_campaign_photo: {
		class: "Sensitive write",
		effects: `Sets a campaign's cover from the photo card. ${CARD_BUTTON}`,
	},
	app_photo_upload_link: {
		class: "Sensitive write",
		effects: `Makes a single-use upload link for the photo card or the campaign editor. ${CARD_BUTTON}`,
	},
};

export const TOOL_ROWS = TOOL_CLASSES.flatMap((toolClass) => [
	...ACTIONS.filter((spec) => TOOL_DOCS[spec.tool].class === toolClass).map(
		(spec) => ({ tool: spec.tool, ...TOOL_DOCS[spec.tool] }),
	),
	...LOCAL_TOOLS.filter(
		(spec) => LOCAL_DOCS[spec.tool].class === toolClass,
	).map((spec) => ({ tool: spec.tool, ...LOCAL_DOCS[spec.tool] })),
]);

export function DocsPage() {
	return (
		<Page
			current="/docs"
			heading="Documentation"
			title="Documentation: Better Giving Connector"
		>
			<img
				class="mark"
				src="/icon.svg"
				width={64}
				height={64}
				alt="Better Giving logo"
			/>
			<p>
				The Better Giving Connector lets a nonprofit manage its Better Giving
				account from your AI assistant. You sign in at better.giving and press
				Allow.
			</p>

			<h2>Demo</h2>
			<p>
				A short recording of an MCP test client: connecting a Better Giving
				account, then listing campaigns, reading fundraising results, creating a
				draft campaign, recording a cash gift, and listing donors. It also shows
				three requests the connector refuses.
			</p>
			<p>
				<a href="/demo.mp4">Demo recording</a>
			</p>
			<video controls preload="metadata" src="/demo.mp4" width={640}>
				<track
					default
					kind="captions"
					src="/demo.vtt"
					srcLang="en"
					label="English"
				/>
				<a href="/demo.mp4">Demo recording</a>
			</video>

			<h2>Address</h2>
			<p>
				Server URL:{" "}
				<a href="https://app.connect.better.giving/mcp">
					https://app.connect.better.giving/mcp
				</a>
			</p>

			<h2>Before you connect</h2>
			<p>You need both of these:</p>
			<ul>
				<li>A Better Giving account you sign in to at better.giving.</li>
				<li>Permission to manage that account.</li>
			</ul>

			<h2>Connect</h2>
			<ol>
				<li>
					In your AI assistant, add the connector at the server URL above.
				</li>
				<li>Press Connect. better.giving opens.</li>
				<li>Sign in to your Better Giving account and press Allow.</li>
				<li>You return to your AI assistant, connected to that one account.</li>
				<li>To start, ask for what you need, like "Show me my campaigns."</li>
			</ol>

			<h3>In Gemini</h3>
			<p>
				Google limits custom apps to people 18 or over in the US, in English,
				with a personal Google Account and History turned on. Source for these
				limits:{" "}
				<a href="https://support.google.com/gemini/answer/17209137">
					Google's help page
				</a>
				.
			</p>
			<ol>
				<li>
					On a computer, open{" "}
					<a href="https://gemini.google.com/customize/connectors?mcp_url=https%3A%2F%2Fapp.connect.better.giving%2Fmcp">
						Gemini with the server URL filled in
					</a>
					. Or open gemini.google.com, choose Customize, then Connectors, press
					+ Custom, and paste the server URL above into MCP Server URL.
				</li>
				<li>Press Next.</li>
				<li>
					Tick "I understand and accept the security and privacy risks of
					connecting this custom app." and press Connect.
				</li>
				<li>On the next screen, scroll down and press Agree and continue.</li>
				<li>
					better.giving opens. If it shows the sign-up page, press Login. Sign
					in, choose your nonprofit and press Allow.
				</li>
				<li>Back in Gemini, under "Save your custom app", press Connect.</li>
				<li>
					To use it, type @Better in a chat and choose Better Giving. Google
					says this also works in Gemini's mobile app.
				</li>
			</ol>

			<h2>Start in Claude</h2>
			<p>
				Once connected, start a new chat, type <code>/better-giving</code> and
				choose it from the menu. Claude may turn it into "Use the skill
				better-giving". Send that, and a card opens with your nonprofit's name
				and buttons for what you can do next.
			</p>
			<p>
				To skip the card, add a request after the command, like "How is my
				campaign doing?" Send them as one message.
			</p>

			<h3>If the command isn't in the menu</h3>
			<p>Send "Open Better Giving" instead. The same card opens.</p>
			<p>To use the command, you need:</p>
			<ul>
				<li>A Pro, Max, Ultra, Team or Enterprise plan.</li>
				<li>
					An account where chat and Cowork are one. If the message box offers a
					choice of Chat or Cowork, yours isn't.
				</li>
				<li>
					A recent model that you chose yourself. The command doesn't work in
					most chats set to Auto.
				</li>
				<li>
					On Team and Enterprise, the Skills over MCP setting turned on. If it's
					off, an owner can turn it on in Organization settings, under
					Connectors. The Plugins and skills setting must be on too.
				</li>
			</ul>
			<p>
				Sources: Claude's pages on{" "}
				<a href="https://claude.com/docs/connectors/building/skills#where-your-skills-load">
					where skills load
				</a>{" "}
				and{" "}
				<a href="https://code.claude.com/docs/en/mcp#turn-on-skills-for-an-organization">
					turning skills on for an organization
				</a>
				.
			</p>

			<h2>What it can do</h2>
			<p>
				Your AI assistant sees only the tools your Better Giving account
				supports. Some aren't available on every account yet.
			</p>

			<h3>Available now</h3>
			<ul>
				<li>
					List and read campaigns and their content, and create a draft
					campaign. Give a goal and an end date, and the draft is set up in one
					step. Donors cannot see a draft until it is published. For the amount
					raised, use fundraising results.
				</li>
				<li>
					Edit a campaign page's title, story, and cover photo, and change its
					goal or end date.
				</li>
				<li>
					Publish or end a campaign. These change what donors see. Your AI
					assistant asks before it publishes or ends a campaign on its own: it
					says what will change and waits for your explicit yes. Pressing
					Publish, or confirming End campaign, on a card is your yes. Where your
					account asks for it, the first time a campaign is published you also
					say where the gifts go: a program, or the general fund. An ended
					campaign stays ended.
				</li>
				<li>
					Create and edit donation forms. On a live form, a change donors would
					see waits for your yes.
				</li>
				<li>
					Make a short-lived, single-use link so you can add a campaign's cover
					photo from your phone. The connector does not upload the file itself.
				</li>
				<li>
					List the nonprofits you are an admin of, and see which one this
					connection is for.
				</li>
				<li>
					Read the main donation page, donation forms, donors, gifts, monthly
					gifts, and fundraising results. Monthly gifts cannot be changed from
					here.
				</li>
			</ul>

			<h3>Coming to more accounts</h3>
			<ul>
				<li>
					Unpublish a campaign, so donors can't see it until you publish it
					again. Your AI assistant waits for your explicit yes. Confirming
					Unpublish on a card is your yes.
				</li>
				<li>
					Edit a campaign page's photos beside the cover, gift tiers, and
					questions, and the donation page's heading, or put the donation page
					back to its default content. The site arranges each page from its
					content, so your AI assistant does not set the design. Resetting
					discards what is there now. Your AI assistant waits for your explicit
					yes before it resets the page.
				</li>
				<li>
					Change a campaign's time zone, or the message shown when it is shared.
				</li>
				<li>
					Record a donation already received in cash or by check. It is not tied
					to a campaign. This writes a record. It moves no money, charges no
					card, and issues no refund. The same details again match the earlier
					gift and record nothing new. Add a distinguishing note to record a
					second gift with the same details.
				</li>
			</ul>

			<h2>Example prompts</h2>
			<p>Once connected, type things like these to your AI assistant:</p>
			<ul>
				<li>Show me my published campaigns.</li>
				<li>How much have we raised this month?</li>
				<li>Start a year-end campaign: $12,000 by Dec 31.</li>
				<li>Show me the gifts we received last week.</li>
				<li>List our donors and how much each has given.</li>
				<li>Write our year-end summary.</li>
				<li>End my campaign.</li>
			</ul>

			<h2>What it cannot do</h2>
			<p>
				It cannot charge a card, refund a gift, or pay out funds. It acts only
				on the account you connected. It does not accept or return the
				connection key.
			</p>

			<h2>Tool reference</h2>
			<p>
				Every tool the connector can offer. Your AI assistant sees only those
				your account supports, and which errors a tool returns can differ by
				account.
			</p>
			<ul>
				<li>Read: changes nothing.</li>
				<li>
					Write: changes your account, but donors see nothing until you publish
					it, or it waits for your yes.
				</li>
				<li>
					Sensitive write: changes what donors see. Before it publishes,
					unpublishes, ends, or resets anything, your AI assistant waits for
					your explicit yes. Pressing Publish, or confirming Unpublish or End
					campaign, on a card is your yes.
				</li>
			</ul>
			<dl class="ds-facts">
				{TOOL_ROWS.map((row) => (
					<div>
						<dt>
							<code>{row.tool}</code>{" "}
							<span class="ds-badge ds-badge-quiet">{row.class}</span>
						</dt>
						<dd>
							<span class="ds-facts-key">Side effects</span> {row.effects}
						</dd>
						<dd>
							<span class="ds-facts-key">Errors</span>{" "}
							{row.errors ? (
								<ul>
									{row.errors.map((error) => (
										<li>{error}</li>
									))}
								</ul>
							) : (
								"Only the errors any tool can return, below."
							)}
						</dd>
					</div>
				))}
			</dl>

			<h3>Cards in the chat</h3>
			<p>
				In your AI assistant, some answers open a card: a welcome with your
				nonprofit's name and what you can do next, presets for a new campaign, a
				new draft with its Publish button, your campaigns with progress, a
				campaign's results, an editor for what a campaign's page says, and a
				photo card. Gemini shows no cards, so it answers in text. The cards are
				served from <code>https://app.connect.better.giving</code> and load
				images only from there, from <code>https://cdn.better.giving</code>, and
				from photo storage run by Vercel. They reach your account only through
				the tools above, and unpublishing or ending a campaign from a card asks
				you to confirm first.
			</p>
			<p>
				Where your AI assistant lets a card save files, a campaign's results
				card can save that campaign's gifts, or all your donors, as a CSV file
				(at most 2,000 rows each; the card says when there are more). The file
				is built in the card from the donation and donor lists, goes to your
				assistant to save, and is not kept by the connector. Text a donor typed
				that a spreadsheet would run as a formula is saved with a leading quote
				so it stays text. A read-only connection can save these files too.
			</p>

			<h3>Errors any tool can return</h3>
			<ul>
				<li>
					The account no longer accepts the connection, or its site moved.
					Connect again.
				</li>
				<li>Not available on this account yet. The other tools still work.</li>
				<li>
					The site didn't answer. Try again in a moment. If it was a change, it
					may have gone through, so your AI assistant checks before trying
					again.
				</li>
				<li>
					The account refused the request, for example an id that doesn't exist.
					The answer says why.
				</li>
				<li>
					Something went wrong on Better Giving's side. Try again in a moment.
					If it was a change, it may have gone through, so your AI assistant
					checks before trying again.
				</li>
			</ul>
			<p>
				Each signed-in connection can make about 120 requests per minute. Past
				that, the account answers with HTTP 429 and the body{" "}
				<code>{'{"code":"rate_limited","status":429}'}</code>, with no
				Retry-After header. The connector passes that answer through without
				retrying, so your AI assistant should wait a minute before trying again.
			</p>

			<h2>Troubleshooting</h2>
			<ul>
				<li>
					If the page says the connection timed out or didn't finish, go back to
					your AI assistant and press Connect again.
				</li>
				<li>
					If the page says better.giving didn't answer or can't connect right
					now, wait a moment and press Connect again.
				</li>
				<li>
					If a tool tells you to reconnect, the account refused the key or
					moved. Connect again.
				</li>
			</ul>
			<p>
				Still stuck? See <a href="/support">Support</a>.
			</p>

			<EndConnection />

			<h2>More</h2>
			<ul>
				<li>
					<a href="/support">Support</a>
				</li>
				<li>
					<a href="/privacy">Privacy policy</a>
				</li>
				<li>
					<a href="/terms">Terms of service</a>
				</li>
				<li>
					<a href="https://better.giving">better.giving</a>
				</li>
			</ul>
		</Page>
	);
}
