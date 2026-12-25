/** @jsxImportSource hono/jsx/dom */
import type { Child } from "hono/jsx";
import { useEffect, useId } from "hono/jsx/dom";
import { Button } from "../ui/button";

/**
 * The inline confirm for taking a live campaign down. Focus starts on "Keep it
 * live"; only the filled button acts, red when it can't be undone.
 */
export function LiveConfirm(props: {
	title: string;
	children: Child;
	action: string;
	destructive?: boolean;
	busy: boolean;
	onKeep: () => void;
	onConfirm: () => void;
}) {
	const id = useId();
	useEffect(() => {
		document.getElementById(`${id}-keep`)?.focus();
	}, [id]);
	return (
		<section
			class="confirm"
			aria-labelledby={`${id}-title`}
			aria-describedby={`${id}-body`}
			onKeyDown={(event: KeyboardEvent) => {
				if (event.key === "Escape" && !props.busy) props.onKeep();
			}}
		>
			<span class={`confirm-tone${props.destructive ? " destructive" : ""}`}>
				<svg
					aria-hidden="true"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<circle cx="12" cy="12" r="10" />
					<line x1="12" x2="12" y1="8" y2="12" />
					<line x1="12" x2="12.01" y1="16" y2="16" />
				</svg>
			</span>
			<h3 id={`${id}-title`} class="confirm-title">
				{props.title}
			</h3>
			<p id={`${id}-body`} class="confirm-body">
				{props.children}
			</p>
			<div class="row">
				<Button
					id={`${id}-keep`}
					variant="secondary"
					disabled={props.busy}
					keepFocus
					onClick={props.onKeep}
				>
					Keep it live
				</Button>
				<Button
					variant={props.destructive ? "destructive" : "primary"}
					busy={props.busy}
					keepFocus
					onClick={props.onConfirm}
				>
					{props.action}
				</Button>
			</div>
		</section>
	);
}
