# Feature and Git workflow

## Working agreement

Work on one reviewable feature at a time. Use short-lived `feat/`, `fix/`, `docs/` or `chore/` branches after the initial baseline. Keep main usable; push completed feature commits promptly during the active development session. Do not auto-commit each keystroke or run a background push watcher.

1. Select a backlog item with explicit acceptance criteria.
2. Implement the smallest complete behavior and update related design decisions.
3. Run checks appropriate to the change; record limitations.
4. Inspect the staged diff for unrelated changes, generated output and secrets.
5. Commit with a focused message, e.g. `feat(workspaces): reconcile idempotent start requests`.
6. Push that branch to origin; use a PR for meaningful feature integration. Do not force-push or merge a PR without authorization.
7. Mark backlog status accurately and include verification evidence in the feature description.

Initial baseline may be committed directly on main. No automatic merge is configured. A later request to merge can authorize that action.

## Commit safety

Never commit environment secrets, runtime project files, auth tokens, dependencies or local tool binaries. Never rewrite shared history to hide a leak: revoke credentials first, then plan cleanup. Do not commit or discard unrelated user edits.

## Check commands

`npm run check` currently validates the design baseline. Runtime lint/typecheck/tests are added as their packages are implemented. Passing documentation checks does not mean application tests passed.
