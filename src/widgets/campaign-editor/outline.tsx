/** @jsxImportSource hono/jsx/dom */
import type { Child } from "hono/jsx";
import { useEffect, useRef, useState } from "hono/jsx/dom";

// lucide's arrow-up, arrow-down and x, which the registry's icon button draws at 20px
function Glyph(props: { children: Child }) {
	return (
		<svg
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			{props.children}
		</svg>
	);
}

export type OutlineItem = { key: string; label: string; summary?: string };

/**
 * The page's sections as a list. With `onMove` each row drags, and also has
 * Move up / Move down buttons, so reordering never needs a pointer. Focus
 * follows a row its button moved; at a list end that button is aria-disabled,
 * not disabled, so it keeps the focus.
 */
export function Outline(props: {
	items: readonly OutlineItem[];
	selected: number;
	onSelect: (index: number) => void;
	onMove?: (from: number, to: number) => void;
	onRemove?: (index: number) => void;
	/** A last row of the list, such as Add block. */
	footer?: Child;
}) {
	const [dragging, setDragging] = useState<number | null>(null);
	const [over, setOver] = useState<number | null>(null);
	const { onMove, items } = props;
	const list = useRef<HTMLOListElement>(null);
	// the caller may key rows by position, which remounts a moved row
	const refocus = useRef<{ row: number; button: "up" | "down" } | null>(null);
	useEffect(() => {
		const target = refocus.current;
		if (!target) return;
		refocus.current = null;
		list.current?.children[target.row]
			?.querySelector<HTMLButtonElement>(`[data-move="${target.button}"]`)
			?.focus();
	}, [items]);
	const move = (e: Event, from: number, button: "up" | "down") => {
		const to = button === "up" ? from - 1 : from + 1;
		if (!onMove || to < 0 || to >= items.length) return;
		if (document.activeElement === e.currentTarget)
			refocus.current = { row: to, button };
		onMove(from, to);
	};
	return (
		<ol class="outline" aria-label="Page sections" ref={list}>
			{items.map((item, i) => (
				<li
					key={item.key}
					class={`outline-item${props.selected === i ? " is-selected" : ""}${over === i && dragging !== i ? " is-over" : ""}${dragging === i ? " is-dragging" : ""}`}
					draggable={onMove ? true : undefined}
					onDragStart={() => setDragging(i)}
					onDragOver={(e: DragEvent) => {
						if (dragging === null) return;
						e.preventDefault();
						setOver(i);
					}}
					onDrop={(e: DragEvent) => {
						e.preventDefault();
						if (dragging !== null && onMove && dragging !== i)
							onMove(dragging, i);
						setDragging(null);
						setOver(null);
					}}
					onDragEnd={() => {
						setDragging(null);
						setOver(null);
					}}
				>
					{onMove && (
						<span class="outline-grip" aria-hidden="true">
							⋮⋮
						</span>
					)}
					<button
						type="button"
						class="outline-pick"
						aria-pressed={props.selected === i}
						onClick={() => props.onSelect(i)}
					>
						<span class="outline-label">{item.label}</span>
						{item.summary && (
							<span class="outline-summary">{item.summary}</span>
						)}
					</button>
					{(onMove || props.onRemove) && (
						<span class="outline-actions">
							{onMove && (
								<>
									<button
										type="button"
										class="ds-icon-bare"
										aria-label={`Move ${item.label} up`}
										aria-disabled={i === 0 ? "true" : undefined}
										data-move="up"
										onClick={(e: Event) => move(e, i, "up")}
									>
										<Glyph>
											<path d="m5 12 7-7 7 7" />
											<path d="M12 19V5" />
										</Glyph>
									</button>
									<button
										type="button"
										class="ds-icon-bare"
										aria-label={`Move ${item.label} down`}
										aria-disabled={i === items.length - 1 ? "true" : undefined}
										data-move="down"
										onClick={(e: Event) => move(e, i, "down")}
									>
										<Glyph>
											<path d="M12 5v14" />
											<path d="m19 12-7 7-7-7" />
										</Glyph>
									</button>
								</>
							)}
							{props.onRemove && (
								<button
									type="button"
									class="ds-icon-bare"
									aria-label={`Remove ${item.label}`}
									onClick={() => props.onRemove?.(i)}
								>
									<Glyph>
										<path d="M18 6 6 18" />
										<path d="m6 6 12 12" />
									</Glyph>
								</button>
							)}
						</span>
					)}
				</li>
			))}
			{props.footer && <li class="outline-footer">{props.footer}</li>}
		</ol>
	);
}
