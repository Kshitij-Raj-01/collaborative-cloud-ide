# ChatGPT editing inside CodeRoom

## User flow

Open a shared workspace, open a source file, then choose **AI agents → Continue with ChatGPT**. Complete OpenAI's sign-in page. Back in CodeRoom, select a model, optionally choose up to three [related files](82-ai-related-file-context.md), describe the change, and choose **Ask ChatGPT**. CodeRoom sends the open file, checked related files and request to the model. The response becomes a proposed full-file edit. Compare the original and proposed text and approve or dismiss it. Approval checks the live file hash and path again, so a teammate's intervening change cannot be overwritten.

The in-app flow handles one file per request. It can edit the open file, create a sibling file after review, or [explain the open file](80-chatgpt-explain.md) without changing it. It does not run commands, edit several files at once, or silently apply AI output. External Codex and Claude Code connections remain under **Advanced** for broader agent workflows. See [new-file proposals](79-chatgpt-new-file.md).

## Connection and security

The server uses OpenAI's open-source dynamic client registration with a stable host ID, one-time OAuth state, PKCE and nonce. It exchanges the code on the server and verifies the ID token signature, issuer, audience, expiry and nonce against OpenAI's JWKS. It requires the `chatgpt.tokens.use.direct` scope. ChatGPT access and refresh tokens live only in server memory, keyed to the CodeRoom session; the browser receives only connection status. Refresh is serialized. Sign-out and disconnect clear local credentials. The issued client ID and validated account identity are stored in `_chatgpt_registration.json` beside local workspace data so a later sign-in reuses the same registration. No provider token is written there.

The ChatGPT OAuth callback requires the same local computer as CodeRoom's `127.0.0.1` server. Inference uses the account's model list and the Responses API with `store: false`, `stream: true`. The request is bounded to a 2,000-character prompt and a 24 KiB file. A result is limited in size and must be valid JSON with a complete replacement file. The user must approve before it enters the live Yjs document. CodeRoom membership is checked before and after inference. The same session can run one request at a time.

The connection requires an eligible ChatGPT plan and network access. Server restart clears active credentials, so choose **Continue with ChatGPT** again. CodeRoom also applies [local request and concurrency limits](83-ai-usage-limits.md). The browser never asks for a ChatGPT password or copied API token. The first sign-in creates an OpenAI dynamic client for this local installation; no manual developer app registration is required. We have automated the protocol with a mocked OpenAI response and tested the proposal approval path. A real OpenAI account sign-in and inference must be tested by the account holder in a running local CodeRoom instance.

## Developer checks

`npm run check` verifies TypeScript, documentation and unit tests. `src/workspace/chatgpt.test.ts` covers registration, single-use state, scope rejection, model listing, a streamed response and approval. Run `npm run dev`, sign in to CodeRoom, open a shared workspace and file, then follow the UI to test a real ChatGPT account.

OpenAI references: [registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).
