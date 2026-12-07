# Python workspace environments

Date: 2026-12-04.

## Requirements and user flow

Run `npm run runtime:setup -- --python` with Docker Desktop available. In an owned shared workspace, open Runtime, choose Python 3.14 under Environment runtime, then Start environment. Wait for ready. Enter `python -E -s -B -u main.py` in Workspace command and choose Run command. Standard-library modules and saved local imports are available. Node.js 24 remains the default for omitted runtime selections and older checkpoints.

The runtime selector is locked during an active environment or an uncertain operation. Stop the environment before switching profiles or capturing later saved file changes. A new generation uses the selected profile and a fresh immutable source snapshot. It is one profile per environment, not a combined Node/Python image. The existing Run file feature still selects its own separate image by file extension.

Members can inspect the active profile and shared command results, but cannot choose profiles or start, stop or execute. The runtime dialog's default choice on a fresh mount is Node; while an environment is active the selector shows its actual profile. Historical metadata describes the recorded generation, not an unsubmitted choice. Commands remain finite and noninteractive; pre-supplied stdin is currently available only for Run file.

## Design

```mermaid
sequenceDiagram
  participant Owner
  participant UI as RuntimeControl
  participant API as Environment API
  participant Manager as EnvironmentManager
  participant Docker
  Owner->>UI: Select node or python, then Start
  UI->>UI: Capture runtime and request ID
  UI->>API: POST environment/start
  API->>API: Authenticate owner and bound JSON
  API->>Manager: Start with selected fixed profile
  Manager->>Manager: Reuse accepted request or validate profile
  Manager->>Manager: Persist profile and immutable source generation
  Manager->>Docker: Resolve fixed image to digest, create restricted container
  Docker-->>Manager: Runtime-specific health check is healthy
  Manager-->>UI: ready + actual runtime
  Owner->>API: Submit bounded workspace command
  API->>Docker: Exec against verified current generation
  Docker-->>UI: Shared stdout, stderr and exit status
```

| Field or rule | Contract |
| --- | --- |
| Start request runtime | Optional node or python; omitted means node, other values rejected |
| Private checkpoint runtime | Saved with the environment record; missing legacy value loads as node |
| Public environment runtime | Actual accepted profile included in status/start/stop views |
| Node image | node:24-alpine resolved to an immutable local image digest |
| Python image | python:3.14-alpine resolved to an immutable local image digest |
| Python keepalive | Fixed Python process sleeping beyond the existing 15-minute lease |
| Python health | Fixed `python -E -s -B -c "pass"` probe |
| Profile change | New request while another profile is active returns 409 |
| Retry | Already recorded request ID returns the accepted environment, regardless of changed retry profile |

The profile is metadata on the existing environment record. There is no new database, image upload endpoint, client-supplied container command, host shell or orchestration permission exposed to the user.

## Code walkthrough

1. `src/workspace/environment.ts` defines EnvironmentRuntime and a strict environmentRuntime validator. environmentProfile maps accepted values to fixed labels, images, health commands and keepalive argv. EnvironmentView permits an absent runtime for legacy fixtures/records; server projections always return its resolved value.
2. `server/environments.ts` validates loaded profiles, defaults legacy records to Node, and captures the profile on a newly accepted generation. The existing operation log is checked first to protect idempotency. New requests cannot silently change an active profile. Boot passes the captured value to image resolution and container creation; recovery retains the profile when marking a generation stopped.
3. `server/environment-docker.ts` resolves the appropriate existing fixed runtime image through DockerEngine. Both profiles use the same non-root UID 1000, no network, read-only root/source mount, dropped capabilities, process/memory/CPU limits, temporary /tmp and bounded logs. Only health and keepalive commands vary.
4. `server/environment-http.ts` forwards the bounded JSON runtime value only after existing session/owner authorization. Member GET access remains unchanged.
5. `src/workspace/RuntimeControl.tsx` captures runtime with the start operation for retries and shows the actual active runtime from server state. `CommandPanel.tsx` supplies the Python file-command placeholder for a Python environment. The command engine continues to use the verified current generation and its existing execution/cleanup protocol.

## Limits and storage

Source is read-only and frozen at start. /tmp persists between commands in that generation but disappears when it stops. The Python standard library and source files are available; package downloads, persistent dependency installation, writable-source reconciliation, live terminal input and app serving remain open. Shell commands still have the existing 10-second foreground budget and 64-KiB output cap. Cancellation, timeout or excess output stops the whole environment. The 15-minute lease, two-active-environment cap, session revocation and restart cleanup are unchanged.

## Verification

Model tests cover strict profile values, fixed argv/policy, runtime capture/retries, active-profile switching, durable metadata, legacy Node defaults and invalid stored profiles. Real Docker tests cover Python health, UID/mount/network/resource policy, Unicode local imports, retained source, Node switching, Python command output/errors/scratch/cancel and abrupt process-crash recovery for both profiles. Browser tests cover lost-response retry equality, member restrictions/output, invalid API values, actual profile metadata, switching generations, mobile controls and logout cleanup.

Run npm run check, npm run build, `npm run runtime:setup -- --all`, npm run test:runtime and npm run test:environment. Docker Desktop and both fixed images are required for integration suites. Missing images produce an actionable language-specific setup command rather than falling back to another language.
