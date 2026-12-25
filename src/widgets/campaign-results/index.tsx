/** @jsxImportSource hono/jsx/dom */
import { ResultsAnswer } from "../model";
import { startWidget } from "../ui/widget";
import { CampaignResults } from "./results";

// It also opens on a create whose draft was made but couldn't be read back.
void startWidget(
	ResultsAnswer,
	CampaignResults,
	"Loading campaign…",
	"This card couldn't load the campaign. Ask to see your campaigns in a moment.",
);
