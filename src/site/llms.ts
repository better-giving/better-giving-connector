// `/llms.txt`, in the llmstxt.org shape: what an AI assistant sent to this site
// needs to tell its user. The Claude and ChatGPT steps come from the help page
// linked under them. The Gemini steps follow Gemini's own screens: Google's help
// page describes another route, so it backs only the limits.
export const LLMS_TXT = `# Better Giving Connector

> A remote MCP server that lets a nonprofit manage its Better Giving fundraising account from its AI assistant.

- Server URL: https://app.connect.better.giving/mcp
- Transport: Streamable HTTP
- Sign-in: OAuth in the browser at better.giving. No API key or client ID is needed. An assistant never needs the user's password.
- Needs: a Better Giving account, and permission to manage it. The connector cannot create an account.

Once connected, an assistant can:

- List, draft, edit, publish and end fundraising campaigns.
- Read the main donation page, and create and edit donation forms.
- Read donors, gifts, monthly gifts and fundraising results.

Some tools aren't available on every account. The connector moves no money: it cannot charge a card, refund a gift or pay out funds.

### Connect in Claude

1. Open https://claude.ai/customize/connectors, press Add, then Add custom connector.
2. Enter the server URL and press Continue. Keep OAuth as the sign-in method and press Add.
3. Press Connect. Sign in at better.giving and press Allow.

On Team and Enterprise plans, an owner adds the connector in Organization settings first. Members then find it in their connectors list and start at step 3.
Source: [Claude help](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

### Connect in ChatGPT

1. Open the Better Giving listing: https://chatgpt.com/plugins/plugin_asdk_app_6ae1304e738c8191a9ba2c0d10fe2f14
2. Press Install plugin if it is shown, then Connect.
3. When better.giving opens, sign in and press Allow.

Availability depends on the user's ChatGPT plan, workspace and region.
Source: [ChatGPT help](https://help.openai.com/articles/20001256)

### Connect in Gemini

1. On a computer, signed in to a personal Google Account, open this link, which fills in the server URL: https://gemini.google.com/customize/connectors?mcp_url=https%3A%2F%2Fapp.connect.better.giving%2Fmcp
   Or open https://gemini.google.com, choose Customize, then Connectors, press + Custom, and paste the server URL into MCP Server URL.
2. Press Next.
3. Tick "I understand and accept the security and privacy risks of connecting this custom app." and press Connect.
4. On the next screen, scroll down and press Agree and continue.
5. better.giving opens. If it shows the sign-up page, press Login. Sign in, choose the nonprofit and press Allow.
6. Back in Gemini, under "Save your custom app", press Connect.
7. To use it, type @Better in a chat and choose Better Giving.

Google limits custom apps to people 18 or over in the US, in English, with a personal Google Account and History turned on.
Source for these limits: [Gemini help](https://support.google.com/gemini/answer/17209137)

## Links

- [Documentation](https://app.connect.better.giving/docs): every tool, what it changes, and example prompts
- [Support](https://app.connect.better.giving/support): connecting, disconnecting, and support@better.giving
- [Privacy policy](https://app.connect.better.giving/privacy): what the connector stores and for how long
- [Terms of service](https://app.connect.better.giving/terms)
- [Better Giving](https://better.giving): the fundraising platform itself
`;
