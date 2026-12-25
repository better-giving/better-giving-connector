/** @jsxImportSource hono/jsx/dom */
import { ThemeArt } from "../campaign-create/art";
import type { CampaignResultsData } from "../model";
import { ImageWithPlaceholder } from "../ui/image";

/**
 * A draft's picture: the campaign's photo, its preset's drawing until one is
 * added, or the plain image frame when neither is known.
 */
export function Picture(props: {
	picture: NonNullable<CampaignResultsData["picture"]>;
}) {
	const { url, theme, origins } = props.picture;
	if (url === null && theme !== null)
		return (
			<div class="cover ds-image-frame" data-state="loaded">
				<ThemeArt theme={theme} />
			</div>
		);
	return (
		<ImageWithPlaceholder class="cover" src={url} alt="" origins={origins} />
	);
}
