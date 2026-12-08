# Publish a CodeRoom project to GitHub

## User flow

1. Start the local collaboration server with `npm run dev`, sign in, and open a shared workspace as its owner.
2. Create a project in a top-level folder (for example, **New project → React + TypeScript**) and wait for the editor to show that files are synced.
3. Open **Source control**, enter a commit message, and choose **Commit saved changes**. A local commit is required before each publish. If other saved files changed, commit those too.
4. On GitHub, create a fine-grained personal access token scoped to the repository you want. Grant **Contents: Read and write**. The repository needs an initial branch; creating it with a README works. If a repository requires workflow-file changes, GitHub may also require **Workflows: Read and write**.
5. Paste the token into **Connect GitHub** in Source control. Choose a project folder and a writable repository, then choose **Push committed project to GitHub**.
6. Open the resulting branch link. The project files appear beneath their CodeRoom project folder. Review the diff and open a GitHub pull request if you want to merge into the repository's default branch.

Repeat steps 3 and 5 after edits. CodeRoom updates the same `coderoom/ROOM-HASH` branch with a fast-forward commit. It never force pushes or writes to the default branch. If the same local commit was already published and the browser lost the response, retry returns the existing GitHub commit. The remote commit SHA differs from the local CodeRoom commit SHA because the remote commit has the destination repository's default branch or previous CodeRoom branch as its parent.

Tokens belong to a single CodeRoom sign-in session and live only in collaboration-server memory. **Disconnect GitHub**, logout, or restart the server to clear the token. The token is not stored in project files, Git remotes, browser storage, URLs, or logs. A server administrator can access server memory, so use a narrowly scoped token and revoke it on GitHub when finished.

## Rules and limits

- Only a workspace owner can publish; members may connect their own GitHub account but cannot publish someone else's workspace.
- Only server-saved files from one top-level project folder are included. Empty folders are not tracked by Git. CodeRoom rejects `.git`, `.env` and `.env.*`, common private-key file names, and `.pem`/`.key`/`.p12`/`.pfx` files; this is a narrow safeguard, so inspect all files for credentials before publishing.
- The selected repository must be writable, active, and initialized with a branch. A new publish refuses to overwrite an existing root folder of the same name. A branch already at the expected CodeRoom project marker can be updated; a branch changed outside CodeRoom is rejected for review.
- GitHub permission or rate-limit errors, server network failures, and external branch races are shown in Source control. GitHub may create an unreferenced tree or commit before a failed branch update; the branch remains unchanged.
- CodeRoom lists up to 500 accessible repositories. A workspace supports at most 64 entries and 8 MiB of text source. Publishing is one project at a time.
- This is a publish workflow, not a GitHub import, pull, merge, conflict resolver, or two-way Git sync.

## How it works

```mermaid
flowchart LR
  Browser[Owner's Source control dialog] --> Local[Authenticated local API]
  Local --> Commit[Require clean local Git commit]
  Local --> Token[Session-scoped GitHub token]
  Commit --> Snapshot[Validate saved project files]
  Token --> API[GitHub Git Data API]
  Snapshot --> API
  API --> Tree[Create tree from destination branch]
  Tree --> RemoteCommit[Create GitHub commit]
  RemoteCommit --> Ref[Create or fast-forward CodeRoom branch]
```

`server/github-http.ts` enforces the local session and owner check. `server/github.ts` validates repository and project identifiers, calls only the fixed `api.github.com` host, and never follows redirects. It creates a tree based on the destination branch, then a GitHub commit parented to the branch head. It creates the branch on first publish and uses `force: false` on updates. A marker in the remote commit identifies the workspace and project; a matching local commit marker makes retries idempotent. `src/workspace/SourceControl.tsx` holds the token only long enough to submit it and displays repository choices and the resulting branch link.

The API uses Origin checking, a SameSite HttpOnly CodeRoom session cookie, and no-store responses. Every mutating step rechecks workspace ownership. If access is revoked while a GitHub request is already in flight, a completed remote request cannot be undone; later operations fail. Never paste a GitHub token into chat or issue trackers.

## API

| Method | Route | Result |
| --- | --- | --- |
| GET | `/api/github/connection` | Connected GitHub login for this session, or null |
| POST | `/api/github/connection` | Validate and hold a personal access token in memory |
| POST | `/api/github/disconnect` | Clear this session's token |
| GET | `/api/github/repositories` | Writable repositories available to the token |
| POST | `/api/workspaces/:room/github/publish` | Owner-only publish with `repository` and `projectId` |

## Verification

Run `npm run check`, `npm run build`, and `npm run test:git`. The model tests use a fake GitHub API to verify the request order, created tree/commit/ref payloads, fast-forward updates, deletion, idempotent retry, secret-path rejection, and collision handling. The browser suite checks the Source control interface and authenticated access. A live push needs a GitHub token entered by the user and an initialized repository; automated tests do not use personal credentials.

GitHub references: [personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens), [Git trees](https://docs.github.com/en/rest/git/trees), [Git commits](https://docs.github.com/en/rest/git/commits), and [Git references](https://docs.github.com/en/rest/git/refs).
