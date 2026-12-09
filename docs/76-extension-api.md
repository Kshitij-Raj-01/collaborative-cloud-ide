# Bundled CodeRoom extensions

CodeRoom now has a small typed API for editor command extensions. Use **Extensions** to enable the shipped Text tools and JavaScript tools in this browser. Enabled commands appear in the command palette. Their edits use `EditorDocument.replace`, so they participate in the same Yjs collaboration and the initiating editor's selective undo history.

To add a bundled extension, export a `CodeRoomExtension` from `src/extensions/bundled.ts` with a stable ID, name, description and commands. Each command receives a read-only active file snapshot, declares when it is supported and returns one bounded replacement range. `src/extensions/api.ts` validates the returned range before the host applies it. The API offers no account, shell or other-file capability. Bundled JavaScript still runs in the trusted browser origin and can use browser APIs, so code review remains necessary.

Bundled code is part of the trusted application build. This is not a runtime package loader or compatibility layer for VS Code Marketplace packages. Review contributed code before adding it to the repository. The enabled list is a browser preference and does not change project files or another collaborator's settings.
