import { Page } from "./page";

export function NotFoundPage(props: { home: string }) {
	return (
		<Page heading="Page not found" title="Page not found · Better Giving" state>
			<div class="ds-page-state">
				<p class="ds-page-state-code">404</p>
				<h1 class="ds-page-state-title">Page not found</h1>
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
