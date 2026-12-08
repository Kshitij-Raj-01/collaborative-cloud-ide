# Switch between React and Node projects

In a shared workspace with more than one project, open **Runtime**, choose a different project folder, and select **Run project**. CodeRoom stops the current read-only app environment, starts the selected runtime, and opens the new protected preview. Only one app environment runs in a room at a time.

```mermaid
flowchart LR
  Select[Choose another project] --> Inspect[Read saved project and current server state]
  Inspect --> Guard{Writable runtime, captured changes, or active command?}
  Guard -->|Yes| Explain[Show reason; keep current environment]
  Guard -->|No| Stop[Stop old generation]
  Stop --> Wait[Wait for confirmed stop]
  Wait --> Start[Start selected runtime]
  Start --> Preview[Open selected app preview]
```

`src/workspace/AppPanel.tsx` requests the selected project runtime from the server, then reads current environment, app, and command status. It switches only from a ready read-only environment when no workspace command is active. Generation checks prevent a delayed response from being mistaken for the new environment. A writable environment or captured runtime changes require their normal review flow. The picker stays available while an app runs; the preview labels the running project so changing the selection does not mislabel the old preview.

The browser test starts React, switches to Node, checks that an active command blocks another switch without stopping Node, then switches back to React after the command finishes. The existing app suite continues to verify private previews and saved-source behavior.
