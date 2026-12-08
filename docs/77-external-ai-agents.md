# Connect external AI agents to a CodeRoom workspace

CodeRoom exposes a local, workspace-scoped MCP endpoint for a user's own Codex or Claude Code client. This is an **external-agent connection**: the conversation and model usage remain in that client's app and account. CodeRoom does not ask for a ChatGPT/Claude password, API key, or provider session token. The AI panel appears in signed-in shared workspaces; each owner or collaborator creates their own connection.

## User flow

1. Open a shared workspace and choose **AI agents → Advanced: connect Codex or Claude Code on this computer → Create connection**.
2. Copy the Codex or Claude Code setup command and run it in PowerShell on the same computer as the local CodeRoom server. Start the agent from that shell. Sign in to the chosen provider using its own supported sign-in flow.
3. Ask the agent to use CodeRoom's `list_files` and `read_file` tools, then `propose_file_edit`. For new files or folders it calls `list_workspace`, then `propose_new_entry` with the current tree version. The proposed text appears in CodeRoom's AI agents panel beside the original text.
4. Review the complete replacement and choose **Approve edit** or **Dismiss**. Approval rechecks the file hash and path against the live collaborative document. A concurrent teammate edit or rename rejects the proposal instead of overwriting it.
5. Choose **Disconnect agent** to revoke the connection. Sign-out, session expiry, membership removal and server restart also stop access.

The one-hour connection token is shown only in the current panel state and is never placed in browser storage, the workspace, command history, or logs. Keep copied setup commands private. A new connection replaces the previous token; it does not erase proposals awaiting review. Claude Code's command uses an environment variable reference in its MCP header configuration. Codex reads the token from the named environment variable. When the connection expires, create a new token and restart the client from a shell with that variable set. If the client reports that the MCP server name already exists, remove that client-side entry and run the copied setup again.

## Boundary and limits

| Boundary | Implemented behavior |
| --- | --- |
| Provider account | Codex and Claude Code authenticate separately in their own apps. CodeRoom never proxies their model requests. |
| MCP access | Streamable HTTP bound to the local server, exact loopback Host, no browser Origin, bearer token hashed in server memory and tied to one CodeRoom session, user and room. Membership is checked on every request and tool call. |
| Tools | List files and the versioned workspace tree; read one current text file and SHA-256 hash after the credential guard; queue a full-file edit against that hash or a new file/folder against the tree version. No command, terminal, Git, dependency install, or direct file-write tool is exposed. |
| Approval | Only the same CodeRoom session that connected the agent can review and approve its proposals. An edit requires the current live file hash and path to match; creation requires the workspace tree version to match. Approved text is applied to the Yjs document or a new entry and persisted. |
| Budgets | 32 local connections, one hour per token, 120 MCP requests per minute per token, four pending proposals per session, 30-minute proposal retention, 100 KiB maximum file text. |

This is a local-first connector. `127.0.0.1` is reachable only from the computer running CodeRoom. A remote teammate cannot use the copied local URL on their own computer; remote hosting requires HTTPS, an authenticated MCP gateway and a revised deployment security review. CodeRoom also offers a simpler in-app ChatGPT flow for one-file edits, described in [the ChatGPT guide](78-chatgpt-in-app.md). The external connector does not install Codex or Claude Code.

External `read_file` checks the live text at read time. It refuses common credential paths and recognizable credential patterns before returning source to the agent. File and folder names remain visible through the list tools. This is the same high-confidence pattern guard used for in-app ChatGPT; it cannot identify every secret or sensitive business document. Review workspace contents before connecting an external agent.

## Implementation

`server/agent-bridge.ts` owns grants, file reads and reviewable proposals. `server/agent-http.ts` serves the browser controls and stateless MCP tools. `AgentPanel.tsx` creates a connection and shows review controls. `Workbench.tsx` mounts it for shared workspaces. The unit tests cover stale edits, approval and revocation; the MCP test checks discovery and tool calls; the Chromium auth test covers the browser review flow with a protocol-level MCP client.

Provider connection syntax follows [Codex MCP setup](https://developers.openai.com/learn/docs-mcp) and [Claude Code MCP setup](https://code.claude.com/docs/en/mcp). Anthropic's [Claude Code legal guidance](https://code.claude.com/docs/en/legal-and-compliance) permits end users to sign in to the unmodified Claude Code binary with their own subscription while prohibiting third-party apps from collecting or relaying Claude subscription tokens. That is why CodeRoom exposes workspace tools to the external client instead of implementing Claude account sign-in.
