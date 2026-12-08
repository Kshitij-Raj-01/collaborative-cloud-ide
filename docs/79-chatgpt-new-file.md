# AI assisted new-file proposals

## User flow

Open a file in a shared workspace. In **AI agents**, choose **Create file beside open file**, enter a file name such as `utils.ts`, select a model, and describe the contents. ChatGPT receives the open file as reference context and the target path. CodeRoom shows the generated file as a pending proposal. Review it and choose **Approve creation** or **Dismiss**. Approval creates the file in the same folder as the reference file.

## Design and limits

The server checks that the reference file exists, the requested name is valid and unused in that folder, and the user still belongs to the room. It captures the workspace tree version before inference. The model returns a bounded JSON object with `summary` and complete `code`; it cannot name an arbitrary path or call file tools. `AgentBridge` queues the new file without writing it. Approval rechecks the tree version and creates the file atomically through the existing workspace store. A teammate's intervening tree change rejects the stale proposal. The same four-proposal-per-session limit applies to edits and creations.

This flow creates one text file per request. It does not install packages, generate multiple files, run generated code, or silently publish to GitHub. Large reference files remain outside the simple ChatGPT flow's 24 KiB limit. The same local-only OAuth connection and provider eligibility requirements in [the ChatGPT guide](78-chatgpt-in-app.md) apply.

## Verification

`src/workspace/chatgpt.test.ts` exercises generation, no write before approval, creation on approval, duplicate-name rejection before inference, and stale tree rejection. The browser test checks the task selector, filename field and request payload. Run `npm run check` and `npm run build` after changes.
