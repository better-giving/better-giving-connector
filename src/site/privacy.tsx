import {
	ACCESS_TOKEN_EXPIRES_IN,
	lifetimeLabel,
	RATE_LIMIT_RETENTION,
	REFRESH_TOKEN_EXPIRES_IN,
	REFRESH_TOKEN_REUSE_INTERVAL,
	SESSION_EXPIRES_IN,
} from "../auth/token-lifetimes";
import { PRIVACY_VERSION } from "./effective-date";
import { Page } from "./page";

// Token lifetimes come from src/auth/token-lifetimes.ts.
export function PrivacyPage() {
	return (
		<Page
			current="/privacy"
			heading="Privacy Policy"
			title="Privacy Policy: Better Giving Connector"
		>
			<p class="meta">
				Version {PRIVACY_VERSION.version}
				<br />
				Effective date: {PRIVACY_VERSION.effective}
				<br />
				Last updated: {PRIVACY_VERSION.lastUpdated}
			</p>
			<p>
				<strong>Correction, 2026-12-26:</strong> earlier versions of this policy
				said that disconnecting the Connector in your AI assistant deletes the
				connection stored here. That isn't always true. If you have disconnected
				that way, also revoke the connection under Integrations in your Better
				Giving account. See Section 6.
			</p>
			<p>
				This Privacy Policy explains how Better Giving, Inc. ("we", "us")
				handles personal data in the Better Giving Connector (the "Connector"),
				available at https://app.connect.better.giving. The Connector lets a
				nonprofit manage its Better Giving account from your AI assistant. You
				connect by signing in at better.giving and pressing Allow. Connections
				made earlier to another Better Giving site keep working until you end
				them (Section 6).
			</p>

			<h2>1. Who we are and how to contact us</h2>
			<p>
				Better Giving, Inc., 18 Cottekill Rd, Rosendale, NY 12472. Contact:
				support@better.giving.
			</p>
			<p>
				<strong>Our role.</strong>
			</p>
			<ul>
				<li>
					For the operator's account and connection data (Section 2.1, except
					campaign drafts), we are the <strong>controller</strong>.
				</li>
				<li>
					For data about a nonprofit's donors, supporters and campaigns that
					passes through the Connector (Section 2.2), including the campaign
					drafts we store (Section 2.1), the{" "}
					<strong>nonprofit operator is the controller</strong> and we act only
					as its <strong>processor / service provider</strong>, processing it
					solely on the operator's instructions to carry out the requested
					action. Donors, and anyone else that data is about, who want to
					exercise rights over it should contact the nonprofit that holds it.
				</li>
			</ul>

			<h2>2. Data we process</h2>
			<h3>2.1 Data we store</h3>
			<dl class="ds-facts">
				<div>
					<dt>Operator account identifier</dt>
					<dd>
						<span class="ds-facts-key">Examples</span> A random ID and a
						placeholder email address at @connection.invalid. The stored account
						name is the constant "Better Giving connection". No name or email
						address is collected.
					</dd>
					<dd>
						<span class="ds-facts-key">Source</span> Created when you connect a
						site
					</dd>
				</div>
				<div>
					<dt>Connected site details</dt>
					<dd>
						<span class="ds-facts-key">Examples</span> Site origin (URL) and
						organization name
					</dd>
					<dd>
						<span class="ds-facts-key">Source</span> Set by the Connector
						(better.giving) and your Better Giving account, when you connect
					</dd>
				</div>
				<div>
					<dt>Site connection key</dt>
					<dd>
						<span class="ds-facts-key">Examples</span> Credential that lets the
						Connector act on your site. Encrypted at rest with AES-256-GCM,
						under a key held as an encrypted secret on the Cloudflare Worker
						that runs the Connector, separate from the database.
					</dd>
					<dd>
						<span class="ds-facts-key">Source</span> Your Better Giving site
					</dd>
				</div>
				<div>
					<dt>OAuth client records</dt>
					<dd>
						<span class="ds-facts-key">Examples</span> Client ID, name, redirect
						URLs, optional contacts, logo, policy URLs, and metadata supplied by
						the app developer, and an encrypted client secret. Contacts may
						include the developer's email.
					</dd>
					<dd>
						<span class="ds-facts-key">Source</span> Your AI assistant
					</dd>
				</div>
				<div>
					<dt>Rate-limit counters</dt>
					<dd>
						<span class="ds-facts-key">Examples</span> A counter whose key is
						the client IP address and the endpoint. An IPv6 address is stored as
						its /64. When a client IP address is not available, that endpoint
						has one shared counter.
					</dd>
					<dd>
						<span class="ds-facts-key">Source</span> The request
					</dd>
				</div>
				<div>
					<dt>Sessions and tokens</dt>
					<dd>
						<span class="ds-facts-key">Examples</span> A session record for each
						connection. Access tokens and refresh tokens are stored as one-way
						(SHA-256) hashes, not the tokens themselves. To handle a retried
						refresh, the latest token response is also kept encrypted. It can be
						used only for {REFRESH_TOKEN_REUSE_INTERVAL} seconds, and the daily
						sweep deletes it within a day after that.
					</dd>
					<dd>
						<span class="ds-facts-key">Source</span> Generated when you connect
					</dd>
				</div>
				<div>
					<dt>Campaign drafts</dt>
					<dd>
						<span class="ds-facts-key">Examples</span> An unpublished edit you
						make to a live campaign through your AI assistant: the campaign's
						settings and page content as you left them. We hold drafts as
						processor for the nonprofit (Section 1).
					</dd>
					<dd>
						<span class="ds-facts-key">Source</span> You, through your AI
						assistant
					</dd>
				</div>
			</dl>

			<h3>2.2 Data relayed to your site</h3>
			<p>
				When you ask your AI assistant to do something, tool requests and
				results (for example campaigns, forms, donation records, and donor
				names, email addresses and donation amounts) travel between your AI
				assistant and <strong>your Better Giving account</strong>. The Connector
				relays this data to complete the request. When your AI assistant lists
				your nonprofits, the names and ids of the nonprofits you are an admin of
				travel the same way. Tool requests and results are held in memory only
				while a request runs and are not written to our logs. The one part we
				store is an unpublished edit to a live campaign, kept as a campaign
				draft (Section 2.1).
			</p>

			<h3>2.3 Logs</h3>
			<ul>
				<li>
					<strong>Application logs:</strong> the tool name, the outcome, and how
					long the call took; the connect step and its outcome; the reason a
					refresh of your AI assistant's access was refused; how many
					connections a sweep removed and how long that took; and, for an error,
					where it happened and the error's name. They do not include tool
					arguments, tool results, tokens, or keys.
				</li>
				<li>
					<strong>Hosting request logs:</strong> Cloudflare, Inc. runs the
					Connector and records one entry for each request: the request method
					and full address, the request headers, the response status, and how
					long it took. Each entry includes your IP address, the approximate
					location Cloudflare works out from it (country, region, city, postal
					code, coordinates and time zone), your network provider, and your
					browser or client type and language. Cloudflare replaces the values of
					cookies and of sign-in, token and key headers with a placeholder. The
					address of a sign-in step can include a one-time code, which cannot be
					used again. Request and response bodies, which carry tool requests and
					results, are not recorded. Our application logs are stored in the same
					place.
				</li>
				<li>
					Cloudflare keeps these logs for up to 7 days, then deletes them. We
					don't send these logs to any other service.
				</li>
			</ul>

			<h3>2.4 What we do not collect</h3>
			<p>
				We do not collect payment card data, and the Connector does not move
				money. We do not knowingly collect government identifiers or health
				information. We do not read your chat history; we only receive what your
				AI assistant sends to a tool.
			</p>

			<h2>3. Why we use it (purposes)</h2>
			<ul>
				<li>To authenticate you and keep you signed in.</li>
				<li>
					To relay your requests to your Better Giving site and return the
					results.
				</li>
				<li>
					To check once a day whether each connection still works, and delete it
					when its key has been revoked.
				</li>
				<li>
					To keep an unpublished edit to a live campaign until you publish or
					discard it.
				</li>
				<li>To detect abuse and diagnose errors (logs).</li>
			</ul>
			<p>
				We do <strong>not</strong> sell or share personal data for advertising,
				we do not use it for profiling or automated decisions with legal or
				similar effects, and we do not use it to train AI models.
			</p>
			<p>
				We do not sell personal information, and we do not share it for
				cross-context behavioral advertising, as those terms are used in the
				California Consumer Privacy Act.
			</p>
			<p>
				California residents may request to know, delete, or correct personal
				information and will not be discriminated against for exercising these
				rights. Contact support@better.giving.
			</p>

			<h2>4. Who receives it (recipients)</h2>
			<dl class="ds-facts">
				<div>
					<dt>Cloudflare, Inc.</dt>
					<dd>
						<span class="ds-facts-key">Role</span> Hosting, request logs, and
						DNS
					</dd>
					<dd>
						<span class="ds-facts-key">Location</span> Cloudflare's global
						network; a request is handled near the client
					</dd>
				</div>
				<div>
					<dt>Turso / ChiselStrike</dt>
					<dd>
						<span class="ds-facts-key">Role</span> Database
					</dd>
					<dd>
						<span class="ds-facts-key">Location</span> AWS us-east-1, United
						States
					</dd>
				</div>
				<div>
					<dt>Your Better Giving account</dt>
					<dd>
						<span class="ds-facts-key">Role</span> Destination of your requests
					</dd>
					<dd>
						<span class="ds-facts-key">Location</span> better.giving
					</dd>
				</div>
				<div>
					<dt>Your AI assistant</dt>
					<dd>
						<span class="ds-facts-key">Role</span> The assistant you chose to
						connect
					</dd>
					<dd>
						<span class="ds-facts-key">Location</span> Governed by its
						provider's privacy policy
					</dd>
				</div>
			</dl>
			<p>
				Your Better Giving site receives the connection key with each request.
				It also receives tool requests, disconnect calls, and one request a day
				that checks whether the key still works. At better.giving, the answer to
				that check lists the nonprofits you are an admin of, and the Connector
				discards it.
			</p>
			<p>
				Campaign photos in the Connector's views load straight from image
				storage: Better Giving's own, hosted by Cloudflare, Inc., or storage run
				by Vercel Inc. When your AI assistant's app shows a photo, your device
				requests it from Cloudflare or Vercel, which receives your IP address
				and browser details, as any website does. The Connector itself sends no
				data to Vercel.
			</p>
			<p>
				When we act as processor for a nonprofit (see "Our role" in Section 1),
				Cloudflare, Inc. is our sub-processor for hosting, and Turso /
				ChiselStrike is our sub-processor for the campaign drafts we store. Tool
				requests and results pass through Cloudflare only while a request runs
				and are not logged. Nonprofits can request our data processing agreement
				and current sub-processor list at support@better.giving.
			</p>
			<p>
				We do not use analytics or telemetry. The Connector's code is{" "}
				<a href="https://github.com/better-giving/better-giving-connector">
					open source
				</a>
				.
			</p>
			<p>
				We may also disclose data where required by law or to protect rights and
				safety, and to a successor in a merger or acquisition, subject to this
				policy.
			</p>

			<h2>5. How long we keep it (retention)</h2>
			<ul>
				<li>
					<strong>Connection key:</strong> the Connector stores its own
					encrypted copy of each connection key. It deletes that copy at once
					when your AI assistant revokes the refresh token, and normally within
					a day after the key is revoked in your Better Giving account, the last
					refresh token expires, or the session ends. If the Connector can't
					complete its daily check of a key, it keeps its copy and tries again
					the next day. It asks your site to revoke the key, and still deletes
					its copy if that request fails.
				</li>
				<li>
					Better Giving revokes a connection key after 90 days without use. The
					Connector's daily check counts as use of the key, so a key the
					Connector still holds doesn't reach that limit. Revoked keys can no
					longer be used and are deleted 30 days after they're revoked.
				</li>
				<li>
					<strong>Access and refresh tokens</strong> are stored as one-way
					(SHA-256) hashes, not the tokens themselves. To handle a retried
					refresh, the latest token response is also kept encrypted. It can be
					used only for {REFRESH_TOKEN_REUSE_INTERVAL} seconds, and the daily
					sweep deletes it within a day after that. A refresh token expires
					after {lifetimeLabel(REFRESH_TOKEN_EXPIRES_IN)} without use. An
					assistant that keeps refreshing receives a new token and the{" "}
					{lifetimeLabel(REFRESH_TOKEN_EXPIRES_IN)} start again. An access token
					expires after {lifetimeLabel(ACCESS_TOKEN_EXPIRES_IN)}.
				</li>
				<li>
					A server-side session record for each connection, with no IP address
					or browser details. The session token is stored as the token itself. A
					session lasts up to {lifetimeLabel(SESSION_EXPIRES_IN)}. When the year
					ends, the connection ends even if a refresh token has time left.
				</li>
				<li>
					<strong>Campaign drafts</strong> are deleted when you publish or
					discard the edit, when the connection ends, or by the daily sweep once
					a draft has gone 30 days without a change.
				</li>
				<li>
					OAuth client registrations store a client ID, a name, redirect URLs,
					optional contacts, a logo, policy URLs, and metadata supplied by the
					app developer, and an encrypted client secret. Contacts may include
					the developer's email. They are kept while the app remains registered;
					contact us to have one removed.
				</li>
				<li>
					A consent record of which app was authorized, and which scopes, is
					deleted with the connection.
				</li>
				<li>
					Authorization codes are single-use, stored as one-way (SHA-256)
					hashes, not the codes themselves, and expire within minutes. The row
					holds the authorization request details, not the code, until the code
					is used or it expires.
				</li>
				<li>
					A rate-limit counter whose key is the client IP address and the
					endpoint. An IPv6 address is stored as its /64. When a client IP
					address is not available, that endpoint has one shared counter. A
					counter is deleted when its last request is more than{" "}
					{lifetimeLabel(RATE_LIMIT_RETENTION)} old.
				</li>
				<li>
					A sign-in that is not finished is deleted by the daily sweep once it
					is more than 1 hour old.
				</li>
				<li>
					<strong>Logs:</strong> Cloudflare keeps the hosting request logs, and
					the application logs recorded with them, for up to 7 days, then
					deletes them. We don't send these logs to any other service.
				</li>
			</ul>

			<h2>6. Your controls and rights</h2>
			<ul>
				<li>
					<strong>End a connection</strong> by revoking it under Integrations in
					your Better Giving account. The key stops working at once. The
					Connector then deletes the encrypted connection key, the OAuth tokens
					and any campaign drafts stored here, normally within a day. If it
					can't complete its daily check, it tries again the next day.
				</li>
				<li>
					Disconnecting or removing the Connector in your AI assistant ends the
					connection only if the assistant then revokes its refresh token, and
					it may not. Gemini didn't when we tested it in December 2026. The
					connection then stays active, with its key and tokens stored here,
					until its last refresh token expires after{" "}
					{lifetimeLabel(REFRESH_TOKEN_EXPIRES_IN)} without use, or until{" "}
					{lifetimeLabel(SESSION_EXPIRES_IN)} after you connected, whichever
					comes first. Campaign drafts are deleted as described in Section 5.
				</li>
				<li>
					<strong>Read-only access</strong>: an AI assistant can ask for
					read-only access. A read-only connection can view your Better Giving
					account and site but not change anything.
				</li>
				<li>
					<strong>Request deletion or access</strong> by emailing
					support@better.giving. We respond within 30 days (or as required by
					law).
				</li>
				<li>
					If we receive a request about donor data, we will forward it to the
					relevant nonprofit.
				</li>
				<li>
					Depending on where you live, you may have rights to access, correct,
					delete, or port your data, object to or restrict processing, and
					complain to your local data protection authority.
				</li>
			</ul>

			<h2>7. Security</h2>
			<p>
				Connection keys are encrypted at rest with AES-256-GCM, under a key held
				as an encrypted secret on the Cloudflare Worker that runs the Connector,
				separate from the database. Traffic uses HTTPS. Our application logs do
				not include keys, tool arguments, or tool results. No system is
				perfectly secure. Report vulnerabilities to security@better.giving.
			</p>

			<h2>8. International transfers</h2>
			<p>
				We store data in the United States. Requests are handled on Cloudflare's
				global network, near the client, so a request may be processed outside
				the United States. When personal data from the EU or UK is transferred,
				we rely on the European Commission's Standard Contractual Clauses and
				the UK Addendum.
			</p>

			<h2>9. GDPR</h2>
			<p>
				If you are in the European Economic Area or the United Kingdom, you can
				ask for access to, correction of, or deletion of the operator account
				and connection data we store, and you can object to or ask us to
				restrict that processing, or ask for a copy of it. Email
				support@better.giving. You can also complain to your local data
				protection authority. We process that account and connection data to
				provide the Connector (GDPR Article 6(1)(b)) and we process security
				logs to protect the service (Article 6(1)(f)). Donor and campaign data
				the Connector handles, including campaign drafts, is controlled by the
				nonprofit.
			</p>

			<h2>10. Children</h2>
			<p>
				The Connector is for nonprofit operators who are at least 18. It is not
				directed to children, and we do not knowingly collect their data.
			</p>

			<h2>11. Changes</h2>
			<p>
				We will post updates on this page and change the "Last updated" date.
				For material changes, we will post a notice on this page and, where we
				have a contact address for your organization through your Better Giving
				account, notify that address, at least 30 days before the change takes
				effect. Earlier versions are listed in the{" "}
				<a href="#changelog">changelog</a> below.
			</p>

			<h2>12. Contact</h2>
			<p>
				Better Giving, Inc. · 18 Cottekill Rd, Rosendale, NY 12472 ·
				support@better.giving
			</p>

			<h2 id="changelog">13. Changelog</h2>
			<ul>
				<li>
					Version {PRIVACY_VERSION.version}, effective{" "}
					{PRIVACY_VERSION.effective}: corrects what earlier versions said about
					disconnecting. Disconnecting in an AI assistant may leave the
					connection active and stored here, and Section 6 now says how to end
					it. Adds the daily check of each connection key, and the logged reason
					when a refresh is refused.
				</li>
				<li>
					Version 1.6, effective 2026-12-25: says campaign photos may also load
					from Better Giving's own image storage, hosted by Cloudflare, Inc.
				</li>
				<li>
					Version 1.5, effective 2026-12-13: lists campaign drafts, the
					unpublished campaign edits we store, and when they are deleted.
				</li>
				<li>
					Version 1.4, effective 2026-12-12: moves hosting and request logs from
					Vercel Inc. to Cloudflare, Inc., names the 7-day log retention and
					what request logs hold, holds the encryption key as a Cloudflare
					Worker secret, says a request may be handled outside the United
					States, and says campaign photos load from Vercel.
				</li>
				<li>
					Version 1.3, effective 2026-10-28: deletes revoked connection keys 30
					days after they're revoked.
				</li>
				<li>
					Version 1.2, effective 2026-10-28: new connections always go through
					better.giving; removes the option to connect your own site's address.
				</li>
				<li>Version 1.1, effective 2026-10-27: adds read-only access.</li>
				<li>Version 1.0, effective 2026-10-25: first published version.</li>
			</ul>
		</Page>
	);
}
