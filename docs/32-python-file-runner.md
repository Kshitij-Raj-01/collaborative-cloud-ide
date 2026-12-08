# Python file execution and runtime profiles

Date: 2026-12-03.

## Requirements and user flow

Start Docker Desktop and run `npm run runtime:setup -- --python` to prepare the Python image only. In an owned shared workspace, create or import a .py file, wait for synchronization, and choose **Run file**. The panel shows the selected runtime, stdout, stderr, exit status and saved-source snapshot. Members can view output; execution and cancellation remain owner actions.

```python
import sys
print("Hello from Python 🌍")
print("Example diagnostic", file=sys.stderr)
```

Python 3.14 supports its standard library and sibling source imports. For example, src/main.py can use `from helper import value` when src/helper.py is also saved in the workspace. The script directory follows Python's ordinary import behavior; workspace-root modules outside that directory need an appropriate project structure. No host Python installation is required. Installed third-party packages, pip installation flows, stdin, terminals, persistent Python environments and Python app previews are outside this slice. Python execution is independent of coloring; [Python syntax colors](33-python-syntax.md) were added in the next editor slice.

| Acceptance criterion | Behavior |
| --- | --- |
| Runtime selection | Saved .py path selects fixed Python 3.14 profile; supported JS/TS paths select Node 24 |
| Execution identity | Inspect the selected local image once, then create with its immutable image ID |
| Snapshot consistency | Later source changes/renames affect future runs; retries retain the original run |
| Local modules | Materialize the entire saved workspace; keep script-relative imports available |
| Output | Unbuffered Python output, Unicode-safe shared stdout/stderr and verified exit code |
| Access | Existing owner-only start/stop and member-only reads; live logout/revocation applies |
| Bounds | Same 5-second runtime, 64-KiB combined output, CPU/memory/PID limits and concurrency cap |
| Isolation | Non-root, read-only source/root, no external network, no host environment forwarding |
| Missing image | Fail with the selected image/setup guidance; do not retry with Node or host execution |
| Recovery | Remove the owned container after completion/cancellation and on controller restart |

The **Runtime** workspace environment remains a Node environment. Python is a per-file job with a fresh captured source directory. Editing a Python file while a job runs does not modify that running snapshot or its recorded language. The output panel labels the executed saved path independently of the currently selected file.

## High-level design

```mermaid
flowchart TD
  Owner[Owner selects Run file] --> Auth[Existing session, ownership and retry checks]
  Auth --> Snapshot[Capture saved tree and source bytes]
  Snapshot --> Profile{Saved file extension}
  Profile -->|py| Python[Fixed Python 3.14 image and argv]
  Profile -->|supported JS or TS| Node[Fixed Node 24 image and argv]
  Profile -->|other| Reject[Reject unsupported file]
  Python --> Image[Inspect local image and retain image ID]
  Node --> Image
  Image --> Create[Existing restricted Docker create and attach]
  Create --> Output[Bounded stdout, stderr and verified exit]
  Output --> Persist[Existing atomic run checkpoint and shared status]
  Create --> Stop[Timeout, output cap, owner stop or session revocation]
  Stop --> Cleanup[Ownership-checked container removal]
  Output --> Cleanup
```

The server accepts fileId/requestId through the existing run route. It does not accept a runtime image or interpreter command. File selection determines a fixed profile after source validation. No new endpoint, role or database table is added.

## Low-level contract

| Data/function | Responsibility |
| --- | --- |
| fileRuntime(path) | Fixed profile: label, image tag and interpreter argv; null for unsupported paths |
| RUNTIME_IMAGE | Existing node:24-alpine default for persistent Node environments |
| PYTHON_RUNTIME_IMAGE | python:3.14-alpine, selected for .py jobs |
| RuntimeEngine.image(path?) | Resolve selected file image; omitted path preserves the existing Node environment contract |
| Run record | Existing path, imageId, snapshotHash, output and status; no schema migration |
| dockerCreateArgs | Apply one common isolation policy and append only the fixed selected interpreter arguments |

The Python tag is listed in [Docker's official-image manifest](https://github.com/docker-library/official-images/blob/master/library/python). Setup explicitly pulls the two approved tags and stops on a pull failure. The Node 24 setup script imports constants from run.ts through Node's existing TypeScript support, so browser/server/setup share the same runtime names. Runtime jobs never pull an image implicitly. A tag may receive maintenance releases; each accepted job resolves and records the installed immutable image ID before container creation.

Python is invoked as a literal argv vector:

```text
python -E -s -B -u -- /workspace/PATH.py
```

The [Python command-line reference](https://docs.python.org/3.14/using/cmdline.html) defines these flags: ignore PYTHON-prefixed environment configuration, disable user-site additions, prevent bytecode cache writes and use unbuffered stdout/stderr. The separator ends interpreter options. Each source path is one argument; spaces and shell punctuation in names do not become host-shell commands. Python's normal script-directory imports remain available. Code is still untrusted arbitrary code inside the existing container boundary; these interpreter options are behavior controls rather than a replacement for Docker isolation.

The selected path belongs to the captured run record. RunManager passes that path to image inspection and container creation even if the live file is later renamed. Existing request IDs return their original result before interpreting a later snapshot. DockerEngine rejects unsupported file profiles and reports a missing selected image without falling back to another runtime. EnvironmentDocker continues calling image() without a path, selecting Node as before.

The shared container policy remains: UID/GID 1000, no external network, all capabilities dropped, no-new-privileges, read-only root and workspace mount, 128 MiB memory/swap bound, one CPU, 64 PIDs and a bounded /tmp tmpfs. Proxy environment variables are explicitly blanked. Output uses the existing streaming UTF-8 decoder and combined cap; the same timeout/cancel/session callbacks own removal and final status. Python stdin is not attached, so input() cannot provide an interactive prompt.

## Code walkthrough and verification

1. [run.ts](../src/workspace/run.ts) centralizes approved runtime selection and runnable-file checks. Adding a future language requires an explicit server-owned profile and validation, not a user-supplied image.
2. [docker.ts](../server/docker.ts) resolves the selected image ID and appends the corresponding interpreter argv to one shared security policy. [runs.ts](../server/runs.ts) supplies the captured path and retains all existing lifecycle behavior.
3. [setup-runtime.mjs](../scripts/setup-runtime.mjs) prepares the selected fixed image, reuses local images, and stops when setup fails. It requires the project's existing Node 24 runtime. `--all` prepares both images for integration tests.
4. [RunPanel.tsx](../src/workspace/RunPanel.tsx) uses the same profile for availability/tooltips and labels executed output with its recorded path. It keeps installed runtimes separate from the current editor selection.
5. [runner.test.ts](../src/workspace/runner.test.ts) verifies extension allowlists, literal Python arguments, identical container isolation, snapshot-selected images, retry/restart behavior and missing-image failure without fallback.
6. [docker.test.ts](../tests/docker/docker.test.ts) executes real nested Python imports/Unicode output, blocks source writes/network/host secrets, verifies bytecode policy, nonzero exits, timeout, output cap, live output, cancellation and Python controller-crash recovery. Existing Node tests remain; persistent environment/command suites check the default-image contract.
7. [runner.spec.ts](../tests/runtime-browser/runner.spec.ts) covers owner execution/member output, denied requests, syntax errors, persisted results, mobile/desktop output and logout cancellation for Python as well as the original Node paths.

Run npm run check, npm run build, `npm run runtime:setup -- --all`, npm run test:runtime and npm run test:runtime:browser. The existing editor/account/Git/preview/environment/command suites remain in CI. Docker-backed tests fail when the engine or required image is unavailable; they do not silently skip.

This feature teaches runtime adapters, fixed executable argument vectors, image identity versus tags, interpreter buffering, source import paths and language-independent execution limits. It extends code execution while retaining one lifecycle and authorization system.
