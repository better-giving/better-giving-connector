import { Page } from "./page";

const HEADING = "Page not found";

export function NotFoundPage(props: { home: string }) {
	return (
		<Page title={`${HEADING}: Better Giving Connector`} state>
			<div class="ds-page-state">
				<p class="ds-page-state-code">404</p>
				<h1 class="ds-page-state-title">{HEADING}</h1>
				<p class="ds-page-state-body">
					There is nothing at this address. It may have moved, or the link may
					be mistyped.
				</p>
				<div class="ds-page-state-actions">
					<a class="ds-btn ds-btn-primary" href={props.home}>
						Back to Better Giving
					</a>
				</div>
			</div>
		</Page>
	);
}
