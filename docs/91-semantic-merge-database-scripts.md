# Semantic merge, database mode, and package scripts

## Automatic merge and review

When both the editor and a writable runtime changed the same JavaScript or TypeScript file, choose **Compare**. CodeRoom parses the baseline, editor, and runtime versions. It proposes an automatic merge only when their top-level declaration order and surrounding text agree, each changed declaration has an unambiguous name, changed declarations do not overlap or refer to each other, and the merged text parses within the 100 KiB file limit. Changed imports, comments between statements, reordered declarations, duplicate names, syntax errors, interacting declarations, and non-code files require manual review.

The comparison shows changed symbols, the proposed merged text, editor-to-runtime differences, and editor-to-proposal differences. Choose **Use automatic merge** and then **Import reviewed changes** to apply it. The server recomputes the proposal from the current saved revision before import; stale reviews are rejected. It never silently overwrites one side. Parsing and simple dependency checks cannot prove program behavior, so inspect the proposal and run project checks afterward. The existing manual merged draft and version choices remain available.

## Transactional local database

Set `COLLABORATION_DATABASE=sqlite` for every server process that shares a workspace directory. CodeRoom uses one SQLite database in WAL mode with a five-second busy timeout and transactional room/document writes. Account and membership state is stored in the same database. On first enablement, it imports existing room JSON files and `_identity.json` within one transaction. Stop all JSON-mode servers first. Once SQLite is enabled, do not run a JSON-mode server against that directory: it would read stale pre-migration files. The migration marker prevents accidental re-import if the database file disappears.

`npm run backup:create` automatically backs up the committed SQLite database when present. The backup tool checks database integrity and checkpoints WAL after all CodeRoom processes are stopped; verify and restore work with the encrypted archive as before. Command history, runtime containers, and GitHub app configuration remain outside this database. The SQLite file must be on a local filesystem shared by the two same-host processes. SQLite WAL permits concurrent readers but one writer at a time. Node 24's built-in `node:sqlite` API is still marked active development; this mode is a local transactional storage step, not multi-host production HA. A remote deployment needs a network database, migration plan, TLS, shared quotas and failover.

## Package scripts

For a saved React or Node project, choose a project in **Commands**, select a script from its `package.json`, and press **Run package script**. The server rereads the saved manifest, validates the script name, then runs `npm run <name>` in the project's prepared Docker environment. Owners can run scripts; members can see the bounded command output. Package scripts have a two-minute limit and 256 KiB output cap. The existing per-workspace and per-server command limits still apply. The container has no project network, and a script may change only its runtime working copy according to the current environment mode. If `package.json` changes, restart the environment to run the updated saved project.
