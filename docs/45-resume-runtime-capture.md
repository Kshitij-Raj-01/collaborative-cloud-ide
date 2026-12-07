# Resume captured runtime files

Date: 2026-12-04.

## Requirements and user flow

After a writable Node/Python environment stops with a valid text capture, Runtime now offers Resume captured runtime. Use it to keep working on those files without first importing them into the collaborative editor or discarding them.

Resume creates a new writable generation of the same runtime profile from the retained captured text, with a fresh lease and new generation ID. It does not use later editor edits as source and it does not alter editor documents. The original editor baseline remains attached so the next stopped capture can still detect changes on both sides. The profile and writable controls display the actual captured mode while capture resolution is pending.

A normal Start still uses saved editor files after import/discard. Resume is specifically a continuation of captured text. It does not preserve running processes, terminal sessions, /tmp scratch, binary files or an arbitrary filesystem volume. Declared npm registry packages are prepared again from the cached dependency volume for Node/React environments. The existing text limits and 16-MiB working tmpfs apply.

If startup fails or preparation is cancelled, the prior capture remains retained. You can review/download it or retry resume from the now-current stopped/failed generation after cleanup. If startup succeeded, later command cancellation/timeout has the existing uncaptured-change behavior; resume does not turn tmpfs into a durable volume. Finish commands, then stop explicitly to capture further work.

## Design

```mermaid
sequenceDiagram
  participant Owner
  participant UI as RuntimeControl
  participant API
  participant Env as EnvironmentManager
  participant Docker
  Owner->>UI: Resume captured runtime
  UI->>UI: Capture request ID and source generation
  UI->>API: POST environment/resume
  API->>API: Authenticate owner; bound JSON; recheck session
  API->>Env: Validate stopped generation and retained capture
  Env->>Env: Persist new generation + original baseline + capture backup
  Env->>Docker: Seed captured text and start same profile
  alt Runtime becomes healthy
    Env->>Env: Persist ready and release startup capture backup
    Env-->>UI: New generation with resumedFrom
  else Startup fails or preparation is stopped
    Env->>Docker: Existing cleanup
    Env->>Env: Keep startup capture for review/retry
    Env-->>UI: Stopped/failed with pendingChanges
  end
```

| Contract | Behavior |
| --- | --- |
| POST environment/resume | Owner-only JSON generation and UUID requestId |
| Preconditions | Current stopped/failed generation, confirmed cleanup, writable baseline and valid capture, no capture error |
| Request replay | Same resume ID returns recorded current state; does not create another generation |
| Action collision | Reusing a start/stop ID as resume or a resume ID as start is rejected |
| Stale generation | A new resume request naming an older generation returns 409 |
| Source | Retained captured text snapshot |
| Conflict baseline | Original editor baseline before the sequence of resumes |
| Runtime/profile | Same Node/Python selection; always writable |
| Public metadata | Optional resumedFrom identifies the previous generation |
| Failure retention | Backup capture persists until readiness is durably recorded |

Existing operation history retains the last 64 lifecycle operations, so retry protection has the same bounded retention as other environment actions. Resume uses the existing two-active-environment cap, lease, ownership checks, image resolution, health checks, directory validation and source materialization. It does not create a second environment for the same workspace while one is active.

## Code walkthrough

1. `server/environments.ts` separates public start from private startSource. Ordinary start keeps its behavior. resume validates access/request/current generation, checks that a safe capture and original baseline exist, and delegates using captured source plus explicit internal resume metadata.
2. The new private record retains the previous captured snapshot as a startup backup and clones the original baseline. It records the resume operation before launching. Boot writes the captured text to the new source seed, starts the fixed profile and keeps the backup until healthy readiness has been persisted. On failed readiness persistence, the in-memory backup is restored before cleanup.
3. A healthy resumed runtime clears the startup backup, so its later stop captures the new working text rather than returning the previous snapshot. Three-way review still uses the original baseline, not the resumed source seed. The sourceHash describes this generation's starting seed and can differ from the conflict baseline.
4. Existing recovery loads the new resume operation type. A failed/interrupted generation retains its backup; a ready generation follows the established capture/cleanup rules. No import or Yjs update is produced by resume itself.
5. `server/environment-http.ts` adds resume to the existing owner lifecycle POST route and forwards only generation/request ID. Callers cannot supply a runtime image, source path or replacement snapshot through resume.
6. `src/workspace/RuntimeControl.tsx` captures resume as a retryable operation, disables repeat controls while pending and shows the actual captured profile/mode. Runtime details expose resumedFrom. The review panel still offers import, compare, ZIP and discard independently.

## Verification

Model tests cover same-profile writable seed, idempotency, action collisions, original baseline across multiple generations, startup failure retention, restart/retry, interruption during preparation, authorization, read-only rejection and stale generations. Real Docker tests resume Node and Python snapshots containing modified and generated files, then modify/stop again and verify the original baseline remains available for conflicts. Browser coverage checks member denial, stale requests, retained files after reopening, lost-response payload equality, mobile controls, unchanged peer edits and later three-version comparison.

Run npm run check, npm run build, npm run test:runtime and npm run test:environment. Full CI retains editor/account/Git/preview/command regressions.

## Remaining work

Durable arbitrary binary volumes, continuous editor/runtime file synchronization and process/terminal reattachment remain open. The bounded npm registry cache is separate from captured runtime files. Resume continues a validated stopped text snapshot, not an arbitrary container filesystem.
