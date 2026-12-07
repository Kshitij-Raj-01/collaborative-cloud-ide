# Install only the runtime you use

Date: 2026-12-07.

## Commands

| Command | Effect |
| --- | --- |
| `npm run runtime:setup` | Prepare the default Node.js 24 Docker image only. |
| `npm run runtime:setup -- --python` | Prepare the Python 3.14 image only when Python execution is wanted. |
| `npm run runtime:setup -- --all` | Prepare both fixed images for the complete Docker integration suites. CI uses this explicitly. |
| `npm run runtime:setup -- --react` | Build the fixed React/Vite image only when app preview is wanted; reuse it on later runs. |
| `npm run runtime:setup -- --refresh` | Pull a fresh Node image even when its tag is installed. Combine `--refresh` with `--python` or `--all` to refresh those choices. |

Setup checks the Docker engine and local image ID before a pull. An installed selected image is reused without a network download. A missing selected image is pulled from its fixed tag. The server itself never pulls images as a side effect of opening a file or starting a run; a missing image produces the language-specific setup command. There is no user-supplied image name or automatic fallback to another interpreter.

The editor has no extension marketplace and downloads no editor extensions. `npm ci` still installs the project's pinned JavaScript development packages. Playwright's Chromium install is explicit for browser tests; ordinary editing does not invoke it. Future language runtimes or extensions should be opt-in, list expected download/storage costs before installation, reuse local caches and provide an explicit removal path. This document is a policy for future additions, not an implemented extension manager.

Additional React/Node packages declared in a saved project manifest are prepared automatically when its environment starts. A short-lived bounded Docker setup container downloads them once per dependency set; a content-addressed volume caches the result. The app environment itself remains offline. See [app dependency and live reload design](63-app-dependencies-and-live-reload.md).

## Code walkthrough

`scripts/setup-runtime.mjs` parses one of `--node`, `--python`, `--react` or `--all`, with Node as the default. It rejects unknown/repeated selectors before contacting Docker. A Docker engine check gives a clear local setup error. Unless `--refresh` is requested, `docker image inspect` checks for a valid immutable local image ID and skips pulls/builds when present. The React selector builds the pinned image from `images/react` once; its trusted build downloads pinned npm packages, while running projects have no network. `--all` retains its original Node/Python meaning; CI invokes `--react` separately for the app suite.

To verify: run the script with `--help`, check that invalid options exit before Docker use, and run the default command twice with Docker Desktop available. The second run should report the installed image and perform no pull. Full CI still validates both runtime images and the Docker integration suites.
