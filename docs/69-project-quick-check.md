# Check a React or Node project

After **Run project** starts a shared React or Node environment, choose the folder under **Project to check** in Runtime and select **Check project**. React runs TypeScript with `--noEmit`; Node runs `node --check` against the saved direct server entry. The output and exit code appear in shared command history. Only the workspace owner can start a check; members can review its result.

```mermaid
sequenceDiagram
  participant Owner
  participant API
  participant Command
  Owner->>API: GET app/project?projectId=...
  API->>API: Validate saved manifest and entry
  API-->>Owner: Runtime and fixed check command
  Owner->>Command: POST /commands (generation, command, requestId)
  Command->>Command: Run offline in current bounded environment
  Command-->>Owner: Shared output, diagnostics and exit code
```

`server/app-manager.ts` derives the check from the saved project, not a browser-supplied script. It quotes the validated folder and Node entry for the container shell. `src/workspace/CommandPanel.tsx` sends the check through the existing finite command path, keeping its retry ID, 10-second timeout, output cap, owner permission, and history behavior. The check does not write build artifacts or install packages.

The fixed React image now includes the starter's pinned `@types/react` and `@types/react-dom` packages; without them TypeScript reported missing JSX declarations even for a valid starter. Tests verify passing React and Node checks, plus a React type error that Vite can render but TypeScript rejects. A quick check is not a production build or a complete test suite. For larger projects, use exported source and the normal project toolchain.

React TypeScript errors now have [clickable file and line navigation](72-react-diagnostic-navigation.md) in shared command output.
