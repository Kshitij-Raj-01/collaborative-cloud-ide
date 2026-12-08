# Select related files for ChatGPT context

In a shared workspace, open the file you want to edit or explain, then open **AI agents**. Check up to three related files before submitting your request. For example, when editing a React component, include its CSS file and a helper module. CodeRoom sends the open file and only the checked files to the selected ChatGPT model. The extra files are read-only context: an edit proposal still targets only the open file, and a new-file proposal still creates only the requested sibling file.

The browser shows the selected count and disables further choices at three. The server treats file IDs as untrusted: it rejects duplicates, the active file, more than three IDs, removed or missing files, and files outside the authorized room. It reads current live Yjs text where available. The open file is limited to 24 KiB; each related file to 16 KiB; all source text together to 48 KiB. Validation and size checks happen before the model request. The ordinary membership and connection checks run again after inference. File paths supplied by the browser are never trusted; the server resolves them from the workspace tree.

The selected file contents go to the model provider for that one request. They are not written to the proposal, browser storage or logs. ChatGPT may use them to explain or compose its answer; it cannot silently edit them through this flow. The existing review and stale-file or stale-tree checks still gate the single proposed change.

Unit coverage checks the exact related file sent and rejects duplicate, active and missing IDs before inference. The Chromium test checks that a selected helper file ID appears in the request payload.
