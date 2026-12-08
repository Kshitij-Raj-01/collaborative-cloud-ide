# Publish a CodeRoom project to GitHub

## One-time GitHub App setup (server operator)

Register a GitHub App in [GitHub Developer settings](https://github.com/settings/apps/new). For the default local ports, set the homepage URL to `http://127.0.0.1:5173/` and the **Callback URL** to exactly `http://127.0.0.1:1234/api/github/oauth/callback`. Grant **Repository permissions → Contents: Read and write**; leave other permissions at their minimum and disable webhooks because CodeRoom does not receive them. Leave **Request user authorization during installation** off: the CodeRoom button starts authorization with a one-time state. Pick the app visibility appropriate for who will use this local server. A GitHub App can only reach repositories where it is installed, and only if the authorizing user also has access.

Copy [.env.example](../.env.example) to `.env.local` in the repository root. Put the app's **Client ID**, newly generated **Client secret**, and app URL slug in `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `GITHUB_APP_SLUG`. Keep `.env.local` private; it is ignored by Git. `npm run dev` loads it and then starts the local web and collaboration servers. Restart the servers after changing these values. If the backend uses a port other than 1234, the callback URL shown above must use that exact port in both the app registration and the running server.

The Client secret is a one-time server configuration credential, never a value each CodeRoom user must paste. There is no default shared CodeRoom GitHub App registration in this repository. Until an operator registers one, the button is disabled with a setup message.

## User flow

1. Start the local collaboration server with `npm run dev`, sign in, and open a shared workspace as its owner.
2. Create a project in a top-level folder (for example, **New project → React + TypeScript**) and wait for the editor to show that files are synced.
3. Open **Source control**, enter a commit message, and choose **Commit saved changes**. A local commit is required before each publish. If other saved files changed, commit those too.
4. Choose **Connect with GitHub**. GitHub displays its authorization screen and sends you back to the same shared workspace. No token is copied into the browser form. If your desired repository is not listed, follow **Install CodeRoom on selected repositories**, then refresh the repository list. The repository needs an initial branch; creating it with a README works. If a repository requires workflow-file changes, the app may also need **Workflows: Read and write**.
5. Choose a project folder and a writable repository, then choose **Push committed project to GitHub**.
6. Open the resulting branch link. The project files appear beneath their CodeRoom project folder. Review the diff and open a GitHub pull request if you want to merge into the repository's default branch.

Repeat steps 3 and 5 after edits. CodeRoom updates the same `coderoom/ROOM-HASH` branch with a fast-forward commit. It never force pushes or writes to the default branch. If the same local commit was already published and the browser lost the response, retry returns the existing GitHub commit. The remote commit SHA differs from the local CodeRoom commit SHA because the remote commit has the destination repository's default branch or previous CodeRoom branch as its parent.

GitHub sends an authorization code to CodeRoom's loopback callback. CodeRoom exchanges it for a user access token on the server, validates the account, and holds that token in memory for the CodeRoom sign-in session. **Disconnect GitHub**, logout, token expiry, or server restart clears the connection. The token is not stored in project files, Git remotes, browser storage, URLs, or logs. GitHub App user tokens expire; reconnect when needed. A server administrator can access server memory and `.env.local`, so protect that machine and the app secret.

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
  Browser[Connect with GitHub] --> Start[Authenticated local start endpoint]
  Start --> GitHub[GitHub authorization]
  GitHub --> Callback[Loopback callback: state + PKCE check]
  Callback --> Token[Session-scoped server token]
  Browser --> Local[Authenticated local API]
  Local --> Commit[Require clean local Git commit]
  Commit --> Snapshot[Validate saved project files]
  Token --> API[GitHub Git Data API]
  Snapshot --> API
  API --> Tree[Create tree from destination branch]
  Tree --> RemoteCommit[Create GitHub commit]
  RemoteCommit --> Ref[Create or fast-forward CodeRoom branch]
```

`server/github-oauth.ts` creates a random, five-minute, one-time state and PKCE verifier. The callback checks that state and the original CodeRoom session before exchanging the code with GitHub; it redirects to the editor without putting the token in the URL. `server/github-http.ts` enforces the local session and owner check. `server/github.ts` validates repository and project identifiers, calls only the fixed `api.github.com` host, and never follows redirects. It creates a tree based on the destination branch, then a GitHub commit parented to the branch head. It creates the branch on first publish and uses `force: false` on updates. A marker in the remote commit identifies the workspace and project; a matching local commit marker makes retries idempotent. `src/workspace/SourceControl.tsx` displays repository choices and the resulting branch link.

The API uses Origin checking, a SameSite HttpOnly CodeRoom session cookie, and no-store responses. The callback is the only API route allowed without an Origin header because it is reached by GitHub's top-level redirect; its random one-time state binds it to the earlier authenticated start request. Every mutating step rechecks workspace ownership. If access is revoked while a GitHub request is already in flight, a completed remote request cannot be undone; later operations fail. Never paste the GitHub App client secret into chat or issue trackers.

## API

| Method | Route | Result |
| --- | --- | --- |
| GET | `/api/github/connection` | Connected GitHub login and server setup status |
| POST | `/api/github/oauth/start` | Begin GitHub authorization for a shared workspace |
| GET | `/api/github/oauth/callback` | Consume GitHub code and state, then return to CodeRoom |
| POST | `/api/github/disconnect` | Clear this session's token |
| GET | `/api/github/repositories` | Writable repositories available to the token |
| POST | `/api/workspaces/:room/github/publish` | Owner-only publish with `repository` and `projectId` |

## Verification

Run `npm run check`, `npm run build`, and `npm run test:git`. The model tests use a fake GitHub API to verify the authorization URL, state/PKCE exchange, replay rejection, request order, created tree/commit/ref payloads, fast-forward updates, deletion, idempotent retry, secret-path rejection, and collision handling. The browser suite checks the Source control interface, redirect return, and authenticated access. A live push needs an installed GitHub App and an initialized repository; automated tests do not use personal credentials.

GitHub references: [GitHub App user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app), [Git trees](https://docs.github.com/en/rest/git/trees), [Git commits](https://docs.github.com/en/rest/git/commits), and [Git references](https://docs.github.com/en/rest/git/refs).
