/** @jsxImportSource hono/jsx/dom */
import { useId, useState } from "hono/jsx/dom";
import { THEME_NAMES, THEMES, type ThemeName } from "../../presets/themes";
import type { CampaignCreateData, CreateResult, Preset } from "../model";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Check } from "../ui/check";
import { type RadioCardContent, RadioGroup } from "../ui/radio";
import { useWidgetState } from "../ui/state";
import { useDate, useWholeMoney } from "../ui/text";
import { callTool } from "../ui/tools";
import { useSession } from "../ui/widget";
import { ThemeArt } from "./art";
import "./create.css";

const isTheme = (value: unknown): value is ThemeName =>
	typeof value === "string" &&
	(THEME_NAMES as readonly string[]).includes(value);

type ShownStep = Exclude<CreateResult["steps"][number]["step"], "form">;

const STEP_LABEL: Record<ShownStep, string> = {
	create: "Campaign created",
	settings: "Goal and end date set",
	page: "Campaign page filled in",
};

/** A preset's radio card: its theme's scene on the cover, its title, and its goal, end date and gift amounts (unless `noGiftAmounts`) below. */
function usePresetCard(giftAmounts: boolean) {
	const money = useWholeMoney();
	const date = useDate();
	const amountsId = useId();
	return (preset: Preset): RadioCardContent => ({
		cover: <ThemeArt theme={preset.theme} />,
		title: (
			<>
				<span class="preset-theme">{THEMES[preset.theme].label}</span>{" "}
				{preset.title}
			</>
		),
		description: (
			<>
				<div>
					Goal <b>{money(preset.goal)}</b>
				</div>
				<div>
					Ends {date(preset.endDate, { month: "short", day: "numeric" })}
				</div>
				{giftAmounts && (
					<>
						<span id={`${amountsId}-${preset.theme}`} hidden>
							Gift amounts
						</span>
						<ul
							class="ds-amount-chips"
							aria-labelledby={`${amountsId}-${preset.theme}`}
						>
							{preset.suggestedAmounts.map((a) => (
								<li key={a.amount} class="ds-amount-chip">
									{money(a)}
								</li>
							))}
						</ul>
					</>
				)}
			</>
		),
	});
}

function Recommendations(props: { data: CampaignCreateData }) {
	const money = useWholeMoney();
	const { recommendations: r, noGiftAmounts } = props.data;
	const items = [
		{ name: "Goal", value: money(r.goal.value), evidence: r.goal.evidence },
		...(noGiftAmounts
			? []
			: [
					{
						name: "Gift amounts",
						value: r.suggestedAmounts.value.map(money).join(", "),
						evidence: r.suggestedAmounts.evidence,
					},
				]),
		{
			name: "Length",
			value: `${r.endDays.value} days`,
			evidence: r.endDays.evidence,
		},
		{
			name: "Theme",
			value: THEMES[r.theme.value].label,
			evidence: r.theme.evidence,
		},
	];
	return (
		<section class="recs" aria-labelledby="recs-title">
			<h3 id="recs-title" class="recs-title">
				{r.basedOnHistory
					? "Recommended from your past results"
					: "Starting points: not enough history yet"}
			</h3>
			<dl class="recs-list">
				{items.map((item) => (
					<div key={item.name} class="rec">
						<dt>{item.name}</dt>
						<dd class="rec-value">{item.value}</dd>
						<dd class="rec-evidence">{item.evidence}</dd>
					</div>
				))}
			</dl>
		</section>
	);
}

function Created(props: {
	result: CreateResult;
	onOpen: () => void;
	onSetEndDate: (day: string) => void;
	error: string | null;
}) {
	const { campaign, failedStep, replayed, openEndDate } = props.result;
	const date = useDate();
	// the form step is always skipped, so it isn't listed
	const steps = props.result.steps.flatMap(({ step, ...s }) =>
		step === "form" ? [] : [{ ...s, step }],
	);
	const filledIn = steps.some(
		(s) => s.step !== "create" && s.status === "done",
	);
	const eyebrow = replayed
		? "Draft already existed"
		: failedStep
			? "Draft created, not finished"
			: "Draft created";
	return (
		<Card
			class="created"
			label={replayed ? "Draft already existed" : "Draft created"}
		>
			<p class="eyebrow">{eyebrow}</p>
			<h3 class="title">{campaign.title}</h3>
			<ul class="checks">
				{steps.map((s) => (
					<Check
						key={s.step}
						state={
							s.status === "done"
								? "done"
								: s.status === "failed"
									? "failed"
									: "todo"
						}
						word={s.status === "skipped" ? "Skipped" : undefined}
					>
						{replayed && s.step === "create"
							? "Draft with this title found"
							: s.step === "settings" && openEndDate
								? "Goal set"
								: STEP_LABEL[s.step]}
						{s.detail ? <span class="muted"> · {s.detail}</span> : null}
					</Check>
				))}
				{openEndDate && (
					<Check state="todo">
						End date {date(openEndDate)} needs a time zone
					</Check>
				)}
			</ul>
			{replayed && (
				<p class="muted">
					A draft with this title already existed.{" "}
					{filledIn
						? "Only what is ticked above was filled in; the rest was left as it was."
						: "Nothing on it was changed."}
				</p>
			)}
			<p class="muted">
				It is a draft, so donors can't see it until you publish.
			</p>
			<div class="row">
				<Button variant="primary" onClick={props.onOpen}>
					Open draft
				</Button>
				{openEndDate && (
					<Button
						variant="secondary"
						onClick={() => props.onSetEndDate(openEndDate)}
					>
						Set end date
					</Button>
				)}
			</div>
			<p class="error-line" role="alert">
				{props.error}
			</p>
		</Card>
	);
}

export function CampaignCreate(props: { data: CampaignCreateData }) {
	const { host } = useSession();
	const money = useWholeMoney();
	const { data } = props;
	const [theme, setTheme] = useWidgetState<ThemeName>(
		"preset",
		data.selected,
		isTheme,
	);
	const [busy, setBusy] = useState<"create" | "customize" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [created, setCreated] = useState<CreateResult | null>(null);

	const preset = data.presets.find((p) => p.theme === theme) ?? data.presets[0];
	const byTheme = new Map(data.presets.map((p) => [p.theme, p]));
	const giftAmounts = data.noGiftAmounts !== true;
	const presetCard = usePresetCard(giftAmounts);

	const openEditor = (result: CreateResult) => {
		setError(null);
		return host
			.sendFollowUp(
				`Open the editor for the draft campaign "${result.campaign.title}" (id ${result.campaign.id}).`,
			)
			.catch(() =>
				setError(
					"Couldn't ask the chat to open it. Ask for the draft by name instead.",
				),
			);
	};

	const setEndDate = ({ campaign }: CreateResult, day: string) => {
		setError(null);
		return host
			.sendFollowUp(
				`Set the end date of the draft campaign "${campaign.title}" (id ${campaign.id}) to ${day}. First ask me which time zone it ends in.`,
			)
			.catch(() =>
				setError(
					"Couldn't ask the chat to set the end date. Ask it yourself, with the draft's name, the date and the time zone.",
				),
			);
	};

	const create = async (then: "stay" | "edit") => {
		if (!preset) return;
		setBusy(then === "edit" ? "customize" : "create");
		setError(null);
		const res = await callTool(host, "app_create_campaign", preset);
		setBusy(null);
		if (!res.ok) {
			setError(res.error);
			return;
		}
		setCreated(res.data);
		if (then === "edit") await openEditor(res.data);
	};

	if (created) {
		return (
			<Created
				result={created}
				onOpen={() => void openEditor(created)}
				onSetEndDate={(day) => void setEndDate(created, day)}
				error={error}
			/>
		);
	}
	const date = useDate();
	const summary = preset
		? `${preset.title} · ${money(preset.goal)} by ${date(preset.endDate)}`
		: "";
	return (
		<Card
			class="create"
			label="Start a campaign"
			footer={
				<div class="ds-card-footer card-foot">
					<span class="summary">{summary}</span>
					<div class="foot-actions">
						<Button
							variant="secondary"
							busy={busy === "customize"}
							disabled={busy !== null}
							onClick={() => void create("edit")}
						>
							Customize
						</Button>
						<Button
							variant="primary"
							busy={busy === "create"}
							disabled={busy !== null}
							onClick={() => void create("stay")}
						>
							Create draft
						</Button>
					</div>
				</div>
			}
		>
			<div class="head">
				<div>
					<h2 class="title">Start a campaign</h2>
					<p class="subtitle">
						Pick a starting point. Everything stays editable. Nothing goes live
						until you publish.
					</p>
				</div>
				<span class="ds-card-status">
					<span class="ds-badge ds-badge-warning">Draft</span>
				</span>
			</div>
			<RadioGroup
				class="presets"
				label="Campaign preset"
				options={THEME_NAMES}
				value={theme}
				onChange={setTheme}
				disabled={busy !== null}
				// the model holds exactly one preset per theme
				renderOption={(t) => presetCard(byTheme.get(t) as Preset)}
			/>
			<Recommendations data={data} />
			<p class="error-line" role="alert">
				{error}
			</p>
		</Card>
	);
}
