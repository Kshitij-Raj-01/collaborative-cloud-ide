# Run a React or Node project in one click

In a saved shared workspace, open **Runtime**, choose a React or Node project folder, and click **Run project**. CodeRoom prepares a read-only environment and opens its protected app preview. The local Docker runtime image must be prepared once (`npm run runtime:setup -- --react` for React, or `npm run runtime:setup` for Node). Packages declared in `package.json` are installed into the existing dependency cache when the environment starts.

If another read-only app is already running, the same action can switch projects after its current commands finish. See the [project switching walkthrough](68-switch-projects.md).

```mermaid
sequenceDiagram
  participant Browser
  participant API
  participant Environment
  Browser->>API: GET app/project?projectId=...
  API->>API: Read saved tree and package.json
  API-->>Browser: react or node
  Browser->>Environment: POST environment/start
  Browser->>Environment: GET environment until ready
  Browser->>API: POST app/start
  API-->>Browser: Protected preview URL
```

`server/app-manager.ts` identifies a pinned React/Vite starter from its saved dependencies. Otherwise it accepts a Node project whose `start` script directly runs a saved `.js`, `.mjs`, or `.cjs` file. This validation runs on the server because the browser may not have opened or loaded `package.json`. The `app/project` endpoint in `server/app-http.ts` requires workspace membership. Only the owner can start the environment and app.

`src/workspace/AppPanel.tsx` implements the button. It requests the runtime, starts the matching environment if needed, waits for readiness, then starts the app. Errors remain visible in the dialog. The existing manual runtime controls remain available for commands, writable files, and recovery.

The one-click flow uses a read-only environment. To change installed packages or Vite configuration in an existing app session, save the changes and choose **Restart with saved edits**. The preview still supports only the pinned React/Vite starter and direct-script Node HTTP apps; it is not a general build-system or arbitrary command launcher.
