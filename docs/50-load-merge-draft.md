# Load a saved merged draft

Date: 2026-12-04.

## Requirements and use

In Runtime file review, choose Use merged text for a file, then Load merged draft for that path. Select a saved .merged.txt file or another UTF-8 text file. The content is loaded into the temporary draft only. It does not update editor files, change captured runtime files, refresh the review or import automatically.

If a nonempty draft would be replaced with different text, a confirmation asks whether to replace it. Cancelling preserves the existing draft. Empty files can deliberately clear a draft after confirmation. The file picker resets after selection so the same file can be selected again. The selected filename does not determine the target path: the labelled control identifies which draft is replaced.

The input file must be at most 100 KiB before decoding. Strict UTF-8 rejects malformed sequences rather than replacing them silently. A UTF-8 BOM is preserved, CRLF/CR become LF, and the existing merged text validator rejects NUL and normalized text over 100 KiB. Errors leave existing drafts intact. Files are read locally with FileReader; no file upload endpoint is added. Extensions and MIME types do not bypass content checks.

Loaded drafts retain the existing temporary lifetime. Refreshing review, closing Runtime, switching active editor view or reloading clears them. Download again to keep a copy. Import remains explicit, owner-only and checked against the current generation and review revision; a loaded file is not proof that the old review is still current.

## Design

```mermaid
flowchart TD
  A[Choose file for a merged path] --> B[Check raw size before reading]
  B --> C[Read locally with request token]
  C --> D{Read still belongs to current draft?}
  D -->|No| E[Ignore late result]
  D -->|Yes| F[Strict UTF-8 and merged-text validation]
  F --> G{Replace different nonempty draft?}
  G -->|Yes| H[Confirm replacement]
  H -->|Cancel| I[Keep current draft]
  H -->|Accept| J[Set temporary draft text]
  G -->|No| J
  J --> K[Existing explicit guarded import]
```

## Code walkthrough

1. src/workspace/merge-draft.ts provides decodeMergedDraft. It bounds the raw byte array, uses TextDecoder with fatal UTF-8 validation and ignoreBOM to retain a leading BOM as source text, then delegates newline/NUL/normalized size checks to mergedRuntimeText.
2. MergeDraftLoader owns the file control, reader reference, monotonically changing request token and local progress/error/status messages. It validates size before starting FileReader.readAsArrayBuffer. A callback only applies if its captured token is still current.
3. A layout effect invalidates and aborts pending reads when the draft value or disabled state changes, and on unmount. The cancel button does the same explicitly. RuntimeFileReview keys the loader by workspace, environment generation, review refresh counter and file path. Refresh therefore invalidates even a reader whose result arrives late, before new server review data is loaded.
4. A successful decode asks before replacing different nonempty text. Only acceptance calls the parent draft update callback. This clears obsolete parent operation messages and updates the existing null-prototype draft map. The loader never invokes import or changes a version choice.
5. The picker is disabled during a read or runtime operation. Manual draft editing remains possible and invalidates the read through the value effect. Source text is handled as text throughout; filenames are not interpreted as workspace destinations.

## Verification

Model tests cover empty files, the exact raw size boundary, Unicode, BOM preservation, newline normalization, NUL, invalid/truncated/overlong/surrogate UTF-8 and raw files over the limit even if newline normalization could shrink them.

The real Docker browser scenario downloads a draft, refreshes review, loads that saved text, rejects malformed/binary/oversized files, cancels replacement, accepts an empty file and preserves peer editor text. It deliberately delays FileReader, refreshes the review, releases the old read and verifies it cannot overwrite the new blank draft. A Unicode/BOM/CRLF load is checked before the existing download/import/collaboration assertions. Mobile screenshot coverage includes the loader controls.

Run npm run check, npm run build and npm run test:environment. Full CI retains editor/account/Git/preview, Docker, file execution and command regressions.

## Remaining work

Durable or collaborative drafts, review metadata bundles and automatic semantic merge remain open. Loading restores only one selected text draft into the current review; it does not recreate historical review state.
