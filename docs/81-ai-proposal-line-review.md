# Line-by-line review for AI proposals

Open **AI agents** in a shared workspace after ChatGPT, Codex or Claude Code proposes a change. CodeRoom shows removed and added lines with original and proposed line numbers. A new file shows added lines; an empty folder shows its creation path. **Show complete file versions** expands the full before and proposed text for inspection. Approval and dismissal remain explicit.

The view reuses the bounded line-diff algorithm and renderer already used by runtime change review. Common unchanged ranges are collapsed by default, with a control to expand them. At most 400 rows render per page. For a large changed block, the renderer accurately shows the removed and added text but labels the comparison approximate because it does not find every matching line inside that block. The server still applies the complete proposal only after it rechecks the current live file hash or workspace tree version; the display does not weaken those checks.

The browser acceptance test proposes both an edit and a new file through the external MCP bridge, checks their changed lines, expands the complete versions, checks a narrow viewport, then approves and verifies the saved result. No new backend endpoint or model call is needed.
