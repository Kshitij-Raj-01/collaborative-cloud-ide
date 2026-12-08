# Create projects in a shared workspace

Open a shared room, choose **New project**, select React + TypeScript or Node.js, and enter a folder name. Any current member can create the starter; everyone with access sees the complete folder. Existing files and open editor history remain in place. The owner can then choose **Runtime → Run project** to launch its preview.

```mermaid
sequenceDiagram
  participant Member
  participant API
  participant Store
  participant Teammate
  Member->>API: POST /workspaces/:room/projects (version, kind, folder)
  API->>API: Check membership before and after body read
  API->>Store: Plan starter against current tree
  Store->>Store: Validate names, limits and existing files
  Store->>Store: Commit tree and Yjs documents together
  API-->>Member: New tree version and folder IDs
  Teammate->>API: Poll file tree
  API-->>Teammate: Complete starter folder
```

`src/workspace/ProjectTemplate.tsx` gathers the project type and name and waits for creation to finish. `src/workspace/Workbench.tsx` keeps the existing local import path; in a shared room it posts only the type, folder name, and file-tree version. The browser never sends the starter file bodies to this route.

`server/workspaces.ts` generates the approved template, reuses `planProjectImport` for path and size checks, constructs each new Yjs document, and writes the tree and documents in one durable record. A stale tree version returns 409; duplicate names and unsupported types return 400. The request requires current room membership. Tests cover owner and collaborator creation, peer visibility, reload, existing text preservation, collisions, stale versions, unsigned access, and revocation.
