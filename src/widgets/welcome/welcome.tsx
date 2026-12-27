/** @jsxImportSource hono/jsx/dom */
import type { Child } from "hono/jsx";
import { useId, useRef, useState } from "hono/jsx/dom";
import {
	WELCOME_CHOICES,
	type WelcomeChoice,
	type WelcomeData,
} from "../model";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { useSession } from "../ui/widget";
import "./welcome.css";

// lucide's blocks, megaphone, chart-column and search
const FORMS_ICON = (
	<>
		<path d="M10 22V7a1 1 0 0 0-1-1H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5a1 1 0 0 0-1-1H2" />
		<rect x="14" y="2" width="8" height="8" rx="1" />
	</>
);

const ICONS: Record<WelcomeChoice, Child> = {
	start: (
		<>
			<path d="M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" />
			<path d="M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14" />
			<path d="M8 6v8" />
		</>
	),
	results: (
		<>
			<path d="M3 3v16a2 2 0 0 0 2 2h16" />
			<path d="M18 17V9" />
			<path d="M13 17V5" />
			<path d="M8 17v-3" />
		</>
	),
	find: (
		<>
			<path d="m21 21-4.34-4.34" />
			<circle cx="11" cy="11" r="8" />
		</>
	),
	"manage-forms": FORMS_ICON,
	"view-forms": FORMS_ICON,
};

const REFUSED = "Couldn’t ask the chat.";
const INSTEAD = "Type it in the message box instead.";
const REFUSED_ALOUD = `couldn’t ask the chat. ${INSTEAD}`;

/** A second press of the same button this soon is the same press. */
const DOUBLE_PRESS_MS = 500;

/**
 * Which nonprofit is connected, and what the person can do next. A press sends
 * its choice to the chat as their own message and, unless the chat refuses it,
 * shows nothing here: the chat may still be asking them to allow it, and the
 * card can't learn what they answered.
 */
export function WelcomeCard(props: { data: WelcomeData }) {
	const { host } = useSession();
	const refusedId = useId();
	const [refused, setRefused] = useState<WelcomeChoice | null>(null);
	const last = useRef<{ choice: WelcomeChoice; at: number } | null>(null);
	const { nonprofit, others, choices } = props.data;
	const name = nonprofit.trim() || "Your nonprofit";

	const ask = (choice: WelcomeChoice) => {
		const at = performance.now();
		const before = last.current;
		if (before?.choice === choice && at - before.at < DOUBLE_PRESS_MS) return;
		last.current = { choice, at };
		setRefused(null);
		host
			.sendFollowUp(WELCOME_CHOICES[choice].message)
			.catch(() => setRefused(choice));
	};

	return (
		<Card class="welcome" label={name}>
			<h2 class="title welcome-name">{name}</h2>
			{others && (
				<p class="muted welcome-others">
					Your other nonprofits aren’t connected here.
				</p>
			)}
			<ul class="welcome-choices">
				{choices.map((choice) => (
					<li key={choice}>
						<Button
							variant="secondary"
							class="ds-btn-field ds-btn-start"
							full
							describedBy={refused === choice ? refusedId : undefined}
							onClick={() => ask(choice)}
						>
							<svg
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								{ICONS[choice]}
							</svg>
							{WELCOME_CHOICES[choice].label}
						</Button>
						{refused === choice && (
							<div class="welcome-refused" id={refusedId}>
								<p class="ds-block-note ds-block-note-error">{REFUSED}</p>
								<p class="ds-field-help">{INSTEAD}</p>
							</div>
						)}
					</li>
				))}
			</ul>
			<p class="ds-sr-only" role="status">
				{refused && `${WELCOME_CHOICES[refused].label}: ${REFUSED_ALOUD}`}
			</p>
		</Card>
	);
}
