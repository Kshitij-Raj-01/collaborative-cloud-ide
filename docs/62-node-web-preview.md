# Node web app preview

Date: 2026-12-07. A saved Node project can now serve HTTP inside the same bounded environment used for **Run file**, with a private browser preview.

## Use it

1. Start Docker Desktop and run `npm run runtime:setup` once. The cached Node image avoids repeat downloads.
2. Create a **Node.js** project, share the workspace, open **Runtime**, choose **Node.js 24**, and start a read-only environment.
3. Choose the project folder and **Run Node app**. The starter's `start` script is `node src/server.js`; the server reads `PORT` (CodeRoom sets it to 5173) and listens on `127.0.0.1` inside the container.
4. View the iframe or open its protected local URL. Saved code and file-tree changes reload the app automatically. Choose **Restart with saved edits** for dependency changes. Stop the environment to end the app.

Another Node project can use its own direct script such as `node server.mjs` or `node src/http.js`, provided the file exists in the saved project and the server listens on `127.0.0.1` port `process.env.PORT` (5173). The project may use Node's built-in modules and additional declared npm registry packages prepared when the environment starts. `npm`, shell pipelines and arbitrary flags are not supported in the preview start script. **Run file** and the bounded terminal remain available for separate commands.

## How it works

`project-templates.ts` creates both an HTTP server and the older CLI example. `app-manager.ts` checks the saved package manifest, direct script path and source snapshot before starting. `app-docker.ts` launches `node` with the validated file as a separate argument in the owned, network-isolated Docker container. The existing loopback fetch and separate-origin HTTP preview check session membership for every request. `AppPanel.tsx` exposes the same preview flow for React and Node.

The real browser acceptance test creates a Node starter, starts the environment and server, sees the HTML heading, denies an outsider, rejects an invalid project, edits the saved server and restarts it with one action, then cuts off the preview when the environment stops. The React acceptance test still runs alongside it.

This adds web server lifecycle and proxy routing to the learning path. Saved code and file-tree changes now sync into a running generation, whose in-container Node supervisor restarts only the app child. The restart action creates a fresh generation for dependency and Vite configuration changes. See [dependency setup and live reload](63-app-dependencies-and-live-reload.md) and [file-tree sync](64-live-app-file-tree.md) for limits. Persistent production hosting and state-preserving HMR remain separate work.
