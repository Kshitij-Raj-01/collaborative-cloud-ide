# Download one project

In a shared workspace, open **Runtime**, choose a folder under **Project folder**, and select **Download project ZIP**. Owners and current members can download even when no environment is running. The archive contains the selected top-level folder and its saved files and subfolders. Other projects and workspace root files are excluded. To export everything, use **Download workspace**.

The export uses the server's saved Yjs state, including files you have not opened. Wait for **Synced to local server** before downloading a recent edit. Offline or recovered editor buffers are separate and must be downloaded individually.

`src/workspace/archive.ts` validates the complete workspace tree, then selects entries by the validated top-level folder path. It preserves the folder as the ZIP root and keeps empty subfolders. `server/workspaces.ts` adds an optional `projectId` query to the existing authenticated export route; without it, the route still exports the whole workspace. The response sets a safe filename based on the folder name. `src/workspace/AppPanel.tsx` offers the picker and download button to both owners and members. Membership and origin restrictions match whole-workspace export; a removed member loses access immediately.

This is source export. To run a React project locally, extract it and run `npm install` then `npm run dev`. For the Node starter, run `npm start` from its folder.
