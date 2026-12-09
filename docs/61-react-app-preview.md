# React app runtime and protected preview

Date: 2026-12-07. This is the first end-to-end web app path for the fixed React + TypeScript starter. Additional npm registry dependencies and live reload are documented in [the follow-up design](63-app-dependencies-and-live-reload.md). The preview remains local and bounded.

Update: [Protected React HMR](75-react-hmr.md) adds WebSocket hot updates after this initial implementation. The limitations below describe the first preview milestone.

## Use it

1. Start Docker Desktop. Once per machine, run `npm run runtime:setup -- --react`. The fixed image contains the starter's pinned React 19.3.1, React DOM 19.3.1, Vite 8.4.0, React plugin 6.3.0 and TypeScript 7.0.2 packages. Repeating setup with a cached image makes no download; `--refresh` explicitly rebuilds it.
2. In a local workspace, choose **New project → React + TypeScript**, then **Share this workspace**. Invite another account if desired.
3. Open **Runtime**, choose **React + Vite**, leave **Writable runtime files** off, and **Start environment**. After it is ready, select the project folder and choose **Run React app**. The preview appears in the Runtime dialog and has its own local URL. **Show app logs** reads the container's bounded log tail.
4. Saved edits to existing code files reload the preview automatically. Choose **Restart with saved edits** after changing dependencies, Vite configuration or the file tree. Stopping the environment ends the app and denies later preview requests.

The React image is built from the checked-in lockfile by a separate explicit setup command. It includes the starter's pinned React and TypeScript tools and React type declarations for the [quick project check](69-project-quick-check.md). The fixed starter reuses that image without project dependency downloads. Additional declared packages are installed once per dependency set in a separate setup container; the running app remains offline. The project does not need a manual `npm install` inside CodeRoom.

## Boundaries and flow

```mermaid
sequenceDiagram
  participant Owner
  participant IDE
  participant API
  participant Docker
  participant Preview
  Owner->>IDE: Start React environment
  IDE->>API: Owner start + saved source snapshot
  API->>Docker: Fixed image, no network, read-only source
  Owner->>IDE: Run React app
  IDE->>API: Owner app start + generation + folder ID
  API->>API: Check membership, fixed package versions and source hash
  API->>Docker: Detached Vite process inside owned container
  API->>Preview: Bind separate loopback origin
  Preview->>API: GET asset with session cookie
  API->>API: Check current membership and generation
  API->>Docker: Fixed loopback GET inside container
  Docker-->>Preview: Bounded asset response
```

The preview server binds an OS-assigned port on `127.0.0.1`. Each project run has its own origin, distinct from the editor. Preview requests accept GET/HEAD only; each asset request checks the HttpOnly session cookie, room membership, container generation and host header. The browser iframe allows scripts inside that separate origin but cannot navigate its parent. Main API origin checks reject requests from preview code. The container has no external network, host Docker socket, host credentials or writable editor source. The React profile has 384 MiB memory, one CPU, 64 processes and a 64 MiB temporary filesystem.

Assets are fetched by a fixed Node program over Docker exec from Vite's container loopback. Each response is limited to 4 MiB; the session cache is capped at 16 MiB and still checks membership before serving an asset. Optimized React dev modules include inline source maps and can exceed 2 MiB, so a smaller bound failed the real browser test. Vite config loading uses `--configLoader runner` so the read-only image need not create `node_modules/.vite-temp` (see [Vite configuration docs](https://v8.vite.dev/config/)). Existing saved code files now trigger a full preview reload; protected WebSocket proxying and state-preserving HMR remain open.

## Code and acceptance evidence

- `images/react` contains the fixed dependency manifest, lockfile and Dockerfile. `scripts/setup-runtime.mjs` builds it only for `--react` and skips cached images.
- `environment.ts` and `environment-docker.ts` add the fixed React profile without changing Node/Python file execution.
- `app-docker.ts` verifies the owned healthy container, starts Vite and fetches bounded responses. It does not run a host shell.
- `app-manager.ts` validates the frozen source and package versions, handles startup, binds a separate preview origin, checks access on every request and caches bounded assets.
- `app-http.ts` exposes owner start, member status and bounded shared logs. `AppPanel.tsx` supplies the run button, status, preview and log view.
- `tests/app-browser/app.spec.ts` runs the real React starter in Docker and Chromium with owner/member/outsider/anonymous accounts, then checks removal and environment stop. `npm run check`, `npm run build`, `npm run test:app` and full CI are the verification gates.

## Remaining limits

Only a top-level folder with the fixed pinned React/Vite core versions is supported. Extra npm registry packages now use a separate cached volume, and saved code and file-tree changes live reload. Next.js, custom backend services, state-preserving HMR and remote deployment require separate work. The image or dependency setup needs network access, while the running project remains network-isolated. The preview is a local development feature, not an Internet-facing service.
