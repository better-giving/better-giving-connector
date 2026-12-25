import {
	lifetimeLabel,
	REFRESH_TOKEN_EXPIRES_IN,
	SESSION_EXPIRES_IN,
} from "../auth/token-lifetimes";

/** The Disconnect section /docs and /support share. */
export function EndConnection() {
	return (
		<>
			<h2>Disconnect</h2>
			<ol>
				<li>
					At better.giving, open your nonprofit's dashboard and choose
					Integrations. Find the connection by its Created date, the day you
					connected this assistant, and press Revoke. The connector loses access
					at once. It then deletes the connection stored here, including any
					unpublished campaign drafts, normally within a day.
				</li>
				<li>Disconnect or remove Better Giving in your AI assistant.</li>
			</ol>
			<p>
				Don't skip step 1: an AI assistant may not tell the connector that you
				disconnected. Gemini didn't when we tested it in December 2026, whether
				we pressed Disconnect or Remove. The connection then stays active and
				stored here until your assistant hasn't used it for{" "}
				{lifetimeLabel(REFRESH_TOKEN_EXPIRES_IN)}, or until{" "}
				{lifetimeLabel(SESSION_EXPIRES_IN)} after you connected, whichever comes
				first.
			</p>
		</>
	);
}
