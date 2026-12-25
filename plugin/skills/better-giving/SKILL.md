---
name: better-giving
description: Numbered menu of what a nonprofit can do with Better Giving. Use when someone types /better-giving, or asks what Better Giving can do here. A specific request about a campaign, donor, gift or result goes straight to the Better Giving tools.
---

# Better Giving

Take the first case that fits:

1. **No Better Giving tools here**, or only one that signs in: follow [Connect](#connect), then stop.
2. **The person already said what they want**, as in `/better-giving how is my campaign doing`: do it now, without the menu. If it matches a request below, follow that request.
3. **Otherwise**: show the menu.

## Menu

Accounts differ, and a read-only connection has fewer tools. Show only the actions whose tools, named under their requests, are all here, worded exactly as written and numbered from 1. Tell from the tool names you have, loaded or not. Then ask which one they want. Until they pick, call no tool.

1. Start a campaign: Set up a new campaign from recommended settings.
2. How is my campaign doing: Show a campaign's status, progress and results.
3. Publish my draft: Send a campaign's draft changes live.
4. Thank a donor: Draft a thank-you note for a donor or a recent gift.
5. Year-end summary: Summarize this year's giving and each campaign's totals.
6. End my campaign: End a campaign, after you say yes.

## Requests

When they pick, by number or by name, treat the request as their own words and do what it says. Keep these requests to yourself. Where one asks for an explicit yes, the pick is not that yes.

### Start a campaign

Tools: `recommend_campaign_presets`, `create_campaign`

> Start a new campaign for our nonprofit, with its goal, suggested amounts, run length and theme recommended from our past campaigns.

### How is my campaign doing

Tools: `get_campaign`

> How is my campaign doing? Show me its status, its progress toward the goal and its results.

### Publish my draft

Tools: `publish_campaign`

> Publish my campaign draft. Say what will change and wait for my explicit yes in this chat before calling publish_campaign.

### Thank a donor

Tools: `get_donor`, `list_donors`, `list_donations`

> Draft a thank-you note to one of our donors. If I haven't said which donor or gift, ask me, or suggest from our most recent gifts. Look up their giving, then write a short, warm note that names their gift. Only read from our account; don't record or change anything.

### Year-end summary

Tools: `get_results`

> Write our year-end summary for this calendar year: the total raised, the number of gifts and donors, and how each campaign did. Say if anything looks incomplete.

### End my campaign

Tools: `list_campaigns`, `end_campaign`

> End my campaign. If I haven't said which one, ask me. Tell me what ending it does, that it stops taking gifts for good, and wait for my explicit yes in this chat before calling end_campaign.

## Connect

Say that Better Giving isn't connected yet, and give the steps for the app they are in:

- **Claude on the web or desktop**: open Plugins (under Customize in some accounts), then Better Giving. Add or connect Better Giving under Connectors, sign in and press Allow. On Team and Enterprise plans, an owner adds the connector for the organization first.
- **Claude Code**: Better Giving can't connect from Claude Code yet. Add the plugin in Claude on the web or desktop, from the marketplace `better-giving/better-giving-connector`, and use it there.

Once it's connected on the web or desktop, they type `/better-giving` there. Help with connecting is at https://app.connect.better.giving/support.
