/** @jsxImportSource hono/jsx/dom */
import type { Child } from "hono/jsx";
import {
	createContext,
	useContext,
	useId,
	useRef,
	useState,
} from "hono/jsx/dom";
import type { Block, CampaignEditorData, Page, PageContent } from "../model";
import { Button } from "../ui/button";
import { ImageWithPlaceholder } from "../ui/image";
import { callTool } from "../ui/tools";
import { useLocale, useSession } from "../ui/widget";
import { hasFormatting, plainText, richText } from "./rich-text";

const PARAGRAPHS = "Leave a blank line between paragraphs.";

/** True on an ended campaign: its fields can be read and copied, not edited. */
const ReadOnly = createContext(false);

function Text(props: {
	label: string;
	value: string;
	rows?: number;
	hint?: string;
	error?: string;
	onInput: (value: string) => void;
}) {
	const id = useId();
	const readOnly = useContext(ReadOnly);
	const hint = readOnly ? undefined : props.hint;
	const hintId = `${id}-help`;
	const errorId = `${id}-err`;
	const described = [
		props.error !== undefined && errorId,
		hint && hintId,
	].filter(Boolean);
	const common = {
		id,
		class: "ds-field-input",
		value: props.value,
		readonly: readOnly,
		"aria-invalid": props.error ? "true" : undefined,
		"aria-describedby": described.length > 0 ? described.join(" ") : undefined,
		onInput: (e: Event) =>
			props.onInput((e.target as HTMLInputElement | HTMLTextAreaElement).value),
	};
	return (
		<div class="ds-field">
			<label class="ds-label" for={id}>
				{props.label}
			</label>
			<div class="ds-field-body">
				{props.rows ? (
					<textarea rows={props.rows} {...common} />
				) : (
					<input type="text" {...common} />
				)}
				{props.error !== undefined && (
					<p class="ds-field-err" id={errorId}>
						{props.error}
					</p>
				)}
				{hint && (
					<p class="ds-field-help" id={hintId}>
						{hint}
					</p>
				)}
			</div>
		</div>
	);
}

/** A rich-text value in a plain box. The typed text is kept beside the document it made, since a blank line at the end is in the one and not the other. */
function RichText(props: {
	label: string;
	rows: number;
	hint?: string;
	value: Record<string, unknown> | undefined;
	onInput: (value: Record<string, unknown>) => void;
}) {
	const { value } = props;
	// a ref: state would draw the box once before its new document arrives, and move the caret
	const typed = useRef<{ doc: unknown; text: string } | null>(null);
	// the document the site sent: text typed back to it keeps its formatting
	const read = useRef(value);
	if (typed.current?.doc !== value) read.current = value;
	return (
		<Text
			label={props.label}
			rows={props.rows}
			hint={
				hasFormatting(value)
					? "An edit here removes this text's links, lists, bold and italics."
					: props.hint
			}
			value={
				typed.current?.doc === value && typed.current
					? typed.current.text
					: plainText(value)
			}
			onInput={(text) => {
				const doc =
					read.current && text === plainText(read.current)
						? read.current
						: richText(text);
				typed.current = { doc, text };
				props.onInput(doc);
			}}
		/>
	);
}

const isTitle = (text: string) => {
	const { length } = text.trim();
	return length > 0 && length <= 200;
};

/** Whether the title is one better.giving takes. */
export const hasValidTitle = (page: Page) =>
	page.pageKind === "content" ||
	page.blocks.every(
		({ type, text }) =>
			type !== "title" || (typeof text === "string" && isTitle(text)),
	);

const STORY_MAX = 10_000;

/** Whether better.giving refuses the story for its length. One as `read` from the site goes back unchanged, which it takes at any length. */
const isLongStory = (text: string, read: Page) =>
	text.length > STORY_MAX &&
	!(
		read.pageKind === "blocks" &&
		read.blocks.some((block) => block.type === "story" && block.text === text)
	);

/** Whether the story is one better.giving takes. */
export const hasValidStory = (page: Page, read: Page) =>
	page.pageKind === "content" ||
	!page.blocks.some(
		({ type, text }) =>
			type === "story" && typeof text === "string" && isLongStory(text, read),
	);

/** An amount above zero with at most `digits` decimals. */
const isAmount = (amount: string, digits: number) =>
	/^\d{1,12}(\.\d+)?$/.test(amount) &&
	(amount.split(".")[1]?.length ?? 0) <= digits &&
	Number(amount) > 0;

/** What was typed, as a plain number. A comma goes only where it groups thousands: 5000,50 isn't 500050. */
const plainAmount = (typed: string) =>
	typed.replace(/[$\s]/g, "").replace(/,(?=\d{3}(?!\d))/g, "");

/** A goal's two decimals, as better.giving takes it. */
const isGoal = (amount: string) => isAmount(amount, 2);
const goalOf = (block: Block) => {
	const { goal } = block as { goal?: { amount?: unknown } | null };
	return typeof goal?.amount === "string" ? goal.amount : "";
};

/** Whether the goal is one the site takes; an empty one means no goal. */
export const hasValidGoal = (page: Page) =>
	page.pageKind === "content" ||
	page.blocks.every((block) => {
		const amount = goalOf(block);
		return block.type !== "goal-bar" || amount === "" || isGoal(amount);
	});

/** Whether every gift amount, what it buys and every question holds something: Standalone takes none of them empty. */
export const hasValidContent = (page: Page) =>
	page.pageKind === "blocks" ||
	((page.content.tiers ?? []).every(
		({ amountMinor, buys }) => amountMinor > 0 && buys !== "",
	) &&
		(page.content.faq ?? []).every(({ question }) => question !== ""));

function Goal(props: { block: Block; onChange: (block: Block) => void }) {
	const id = useId();
	const readOnly = useContext(ReadOnly);
	const amount = goalOf(props.block);
	const wrong = amount !== "" && !isGoal(amount);
	return (
		<div class="ds-field">
			<label class="ds-label" for={id}>
				Goal (USD)
			</label>
			<input
				id={id}
				class="ds-field-input"
				type="text"
				inputmode="decimal"
				value={amount}
				readonly={readOnly}
				aria-invalid={wrong ? "true" : undefined}
				aria-describedby={`${id}-err ${id}-help`}
				onInput={(e: Event) => {
					const typed = plainAmount((e.target as HTMLInputElement).value);
					props.onChange({
						...props.block,
						goal: typed === "" ? null : { amount: typed, currency: "USD" },
					});
				}}
			/>
			<p class="ds-field-err" id={`${id}-err`}>
				{wrong
					? "Enter an amount above zero, with at most two decimals, such as 5000 or 5000.50."
					: ""}
			</p>
			<p class="ds-field-help" id={`${id}-help`}>
				{readOnly ? "" : "Leave it empty for no goal."}
			</p>
		</div>
	);
}

/** The cover, and its replacement through the site's own upload page: a single-use link the operator opens. */
function Photo(props: {
	data: CampaignEditorData;
	has: boolean;
	src: string | null;
	alt: string;
}) {
	const { host } = useSession();
	const readOnly = useContext(ReadOnly);
	const hintId = useId();
	const [error, setError] = useState<string | null>(null);
	const live = props.data.campaign.status === "published";
	// a live better.giving campaign takes no photo while its edits wait as a draft
	const first =
		live && props.data.draftsLiveEdits
			? "Publish your edits first"
			: "Save your edits first";
	const open = async () => {
		setError(null);
		const res = await callTool(host, "app_photo_upload_link", {
			id: props.data.campaign.id,
		});
		if (!res.ok) {
			setError(res.error);
			return;
		}
		const { url } = res.data;
		await host.openLink(url).catch(() => {
			setError(
				`Couldn't open the page. It's at ${url} if you'd like to copy it.`,
			);
		});
	};
	if (readOnly && props.src === null) return null;
	return (
		<div class="ds-field editor-photo">
			<p class="ds-label">Cover photo</p>
			<div class="stack">
				{props.src !== null && (
					<ImageWithPlaceholder
						src={props.src}
						alt={props.alt}
						origins={props.data.imageOrigins}
					/>
				)}
				{!readOnly && (
					<Button
						variant="secondary"
						full
						describedBy={hintId}
						onClick={() => void open()}
					>
						{props.has ? "Replace photo" : "Add photo"}
					</Button>
				)}
			</div>
			{!readOnly && (
				<p class="ds-field-help" id={hintId}>
					{live && "Donors see a new photo as soon as it's uploaded. "}
					{first}, then upload on the one-time page this opens. Reopen the
					editor before you edit again.
				</p>
			)}
			{error && (
				<p class="error-line" role="alert">
					{error}
				</p>
			)}
		</div>
	);
}

const count = (n: number, locale: string) =>
	new Intl.NumberFormat(locale).format(n);

/** One part of better.giving's page: its title, story, cover or goal. Any other block is saved as it was read. */
function BlockField(props: {
	data: CampaignEditorData;
	block: Block;
	onChange: (block: Block) => void;
}) {
	const { block, onChange } = props;
	const locale = useLocale();
	const text = typeof block.text === "string" ? block.text : "";
	const setText = (value: string) => onChange({ ...block, text: value });
	switch (block.type) {
		case "title":
			return (
				<Text
					label="Title"
					error={
						isTitle(text) ? "" : "Enter a title between 1 and 200 characters."
					}
					value={text}
					onInput={setText}
				/>
			);
		case "story":
			return (
				<Text
					label="Story"
					rows={10}
					hint={PARAGRAPHS}
					error={
						isLongStory(text, props.data.page)
							? `Shorten the story to ${count(STORY_MAX, locale)} characters or fewer. It has ${count(text.length, locale)}.`
							: ""
					}
					value={text}
					onInput={setText}
				/>
			);
		case "hero": {
			const src = typeof block.image_url === "string" ? block.image_url : null;
			return (
				<Photo
					data={props.data}
					has={src !== null}
					src={src}
					alt="The cover now"
				/>
			);
		}
		case "goal-bar":
			return <Goal block={block} onChange={onChange} />;
		default:
			return null;
	}
}

/** The decimals `currency` has (2 for USD, 0 for JPY). */
const decimalsOf = (currency: string, locale: string): number =>
	new Intl.NumberFormat(locale, {
		style: "currency",
		currency,
	}).resolvedOptions().maximumFractionDigits ?? 2;

/** A gift amount. Text that is no amount is handed up as 0, which holds Save. */
function TierAmount(props: {
	label: string;
	amountMinor: number;
	digits: number;
	onInput: (amountMinor: number) => void;
}) {
	const id = useId();
	const readOnly = useContext(ReadOnly);
	const { amountMinor, digits } = props;
	const factor = 10 ** digits;
	// the typed text is kept beside its amount, which prints "12.50" as 12.5
	const typed = useRef<{ amountMinor: number; text: string } | null>(null);
	const wrong = amountMinor === 0;
	return (
		<div class="ds-field">
			<label class="ds-label" for={id}>
				{props.label}
			</label>
			<div class="ds-field-body">
				<input
					id={id}
					class="ds-field-input"
					type="text"
					inputmode="decimal"
					value={
						typed.current?.amountMinor === amountMinor
							? typed.current.text
							: String(amountMinor / factor)
					}
					readonly={readOnly}
					aria-invalid={wrong ? "true" : undefined}
					aria-describedby={`${id}-err`}
					onInput={(e: Event) => {
						const text = (e.target as HTMLInputElement).value;
						const plain = plainAmount(text);
						const minor = isAmount(plain, digits)
							? Math.round(Number(plain) * factor)
							: 0;
						typed.current = { amountMinor: minor, text };
						props.onInput(minor);
					}}
				/>
				<p class="ds-field-err" id={`${id}-err`}>
					{wrong &&
						(digits === 0
							? "Enter a whole amount above zero."
							: `Enter an amount above zero, with at most ${digits} decimals, such as 25 or ${(12.5).toFixed(digits)}.`)}
				</p>
			</div>
		</div>
	);
}

/** A named group of repeated fields. The first one comes from the chat. */
function Group(props: { name: string; empty: boolean; children: Child }) {
	if (useContext(ReadOnly) && props.empty) return null;
	return (
		<fieldset class="editor-group">
			<legend>{props.name}</legend>
			{props.empty ? (
				<p class="muted">None yet. Ask in the chat to add some.</p>
			) : (
				<div class="editor-items">{props.children}</div>
			)}
		</fieldset>
	);
}

const patched = <T,>(list: readonly T[], at: number, patch: Partial<T>): T[] =>
	list.map((item, i) => (i === at ? { ...item, ...patch } : item));

/** Standalone's page, whose layout the site picks from what these fields hold. */
function ContentFields(props: {
	data: CampaignEditorData;
	content: PageContent;
	onChange: (content: PageContent) => void;
}) {
	const { data, content } = props;
	const { hero, tiers = [], faq = [] } = content;
	const currency = data.formAmounts[0]?.currency ?? "USD";
	const digits = decimalsOf(currency, useLocale());
	const set = (patch: Partial<PageContent>) =>
		props.onChange({ ...content, ...patch });
	return (
		<>
			<Text
				label="Heading"
				value={content.heading ?? ""}
				onInput={(heading) => set({ heading })}
			/>
			<Text
				label="Intro"
				rows={3}
				value={content.lede ?? ""}
				onInput={(lede) => set({ lede })}
			/>
			<RichText
				label="Story"
				rows={10}
				hint={PARAGRAPHS}
				value={content.story}
				onInput={(story) => set({ story })}
			/>
			<Photo
				data={data}
				has={hero !== undefined}
				src={hero ? (data.images[hero.imageId] ?? null) : null}
				alt={hero?.alt ?? ""}
			/>
			{hero && (
				<Text
					label="Photo description (alt text)"
					value={hero.alt ?? ""}
					onInput={(alt) => set({ hero: { ...hero, alt } })}
				/>
			)}
			<Group name="Gift amounts" empty={tiers.length === 0}>
				{tiers.map((tier, i) => (
					<div key={i} class="ds-field-grid">
						<TierAmount
							label={`Amount ${i + 1} (${currency})`}
							amountMinor={tier.amountMinor}
							digits={digits}
							onInput={(amountMinor) =>
								set({ tiers: patched(tiers, i, { amountMinor }) })
							}
						/>
						<Text
							label={`What amount ${i + 1} buys`}
							error={tier.buys === "" ? "Enter what this amount buys." : ""}
							value={tier.buys}
							onInput={(buys) => set({ tiers: patched(tiers, i, { buys }) })}
						/>
					</div>
				))}
			</Group>
			<Group name="Questions" empty={faq.length === 0}>
				{faq.map((item, i) => (
					<div key={i} class="stack">
						<Text
							label={`Question ${i + 1}`}
							error={item.question === "" ? "Enter a question." : ""}
							value={item.question}
							onInput={(question) =>
								set({ faq: patched(faq, i, { question }) })
							}
						/>
						<RichText
							label={`Answer ${i + 1}`}
							rows={4}
							value={item.answer}
							onInput={(answer) => set({ faq: patched(faq, i, { answer }) })}
						/>
					</div>
				))}
			</Group>
		</>
	);
}

/** What a campaign's page says, as fields. The site picks how it looks, so nothing here adds, moves, removes or styles a part of it. */
export function PageFields(props: {
	data: CampaignEditorData;
	page: Page;
	onChange: (page: Page) => void;
}) {
	const { data, page, onChange } = props;
	return (
		<ReadOnly.Provider value={data.campaign.status === "ended"}>
			<div class="editor-fields">
				{page.pageKind === "content" ? (
					<ContentFields
						data={data}
						content={page.content}
						onChange={(content) => onChange({ pageKind: "content", content })}
					/>
				) : (
					page.blocks.map((block, i) => (
						<BlockField
							key={`${block.type}-${i}`}
							data={data}
							block={block}
							onChange={(next) =>
								onChange({
									pageKind: "blocks",
									blocks: page.blocks.map((b, j) => (j === i ? next : b)),
								})
							}
						/>
					))
				)}
			</div>
		</ReadOnly.Provider>
	);
}
