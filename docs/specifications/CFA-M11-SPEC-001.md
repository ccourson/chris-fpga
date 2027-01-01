# CFA-M11-SPEC-001 — Project Persistence

Status: Approved. Target release: v0.11.0.
Depends on M08 device/configuration validation and M10 browser workbench.

## Portable project document

The version-one `cfa-project` document wraps the existing portable
`cfa-configuration` document without modifying its format or semantics.

```json
{
  "format": "cfa-project",
  "schemaVersion": 1,
  "metadata": {
    "name": "My project",
    "author": "",
    "description": ""
  },
  "configuration": { "format": "cfa-configuration", "schemaVersion": 1 }
}
```

The configuration shown above is abbreviated; actual files contain the complete
validated device-specific programming, including `deviceId`, `deviceVersion`,
routing, clocks, blocks and I/O. The existing core validator normalizes it and
rejects incompatible device versions, missing resources and illegal routes.
Metadata consists of a required nonblank name (maximum 100 characters), author
(maximum 100), and description (maximum 2000). Values are strings and trimmed.
Unknown fields are omitted from the normalized document. UTF-8 project files
are limited to 1 MiB before parsing. A UTF-8 BOM is accepted. Exported files are
pretty-printed JSON with an ASCII-safe `.cfa.json` filename.

The project is a design artifact, not a runtime snapshot. Tick, register state,
external pin stimuli, trace history, UI selection, diagnostics, and verification
results are not persisted. A future hardware downloader can consume the original
validated `configuration` member directly. No device flashing is included.

## Workbench operations

- **New:** initialize all resources for the loaded CFA-Micro definition, with
  LUTs set to zero in combinational mode, disconnected local and global routes,
  disconnected clock sinks, manual-low clock sources, and every I/O input-only
  (output enable disabled).
- **Open JSON:** load one local project file, validate its schema, metadata and
  configuration, then activate the separately initialized worker candidate.
  Invalid or cancelled imports preserve the active project and its autosave.
- **Save JSON:** request a browser download of the applied project. The browser
  controls the destination; the workbench cannot verify it was retained.
- **Load counter:** restore the original counter configuration and example
  metadata from the bundled example. Its formal verification remains available.
- **Project details:** edit the name, author and description; changes commit on
  change/blur. Invalid edits are rejected and the previous metadata is restored.

New, open, example loading, saving and metadata editing require stopped
execution and no unapplied configuration draft. Apply or discard the draft
first. Project replacement prompts for confirmation because the autosave slot
holds one project, not a history. A file read locks execution and configuration
editing. The worker's `openProject` command replaces the engine transactionally,
resets the tick and stimuli, restores default trace selectors, and clears old
verification results. Apply likewise clears verification results but preserves
trace selectors. The selected clock is reset to CLK0 upon project replacement.
The N0 drive controls remain available for the physical N0 pin on any project;
they are a counter reset only when that pin is programmed accordingly.

## Browser-local persistence

`localStorage` key `chris-fpga-studio.project.v1` stores the last successfully
activated project and committed metadata, never an unapplied draft. The
workbench restores it at startup, at tick zero and stopped. If it is missing,
the counter is loaded and autosaved. Invalid or unavailable storage causes a
visible warning and a counter fallback; the original stored bytes are not
replaced on startup. An explicit successful project change can create a new
autosave. Storage-write failure leaves the in-memory design intact and advises
saving a JSON file. Browsers may restrict storage or evict it; save JSON for
long-term portability. Autosave is scoped to the browser origin/profile and
holds only the most recent project. It is not a backup or cross-device sync.
Reload/navigation is guarded when possible for unapplied configuration edits,
uncommitted metadata, or a project without a successful autosave.

## Verification

Seven new tests cover schema normalization, round-trip design fidelity, blank
configuration, validation and bounds, storage success/failure, transactional
worker project replacement, and simulated-DOM UI workflows with the real
engine. All 163 M10 tests are retained. Actual browser layout, native file
picker/download, and real browser localStorage behavior are local acceptance
checks because Chromium is unavailable in the build environment.

Next: CFA-M12 — Portable C++ FPGA Engine; M13 — Virtual FPGA Hardware Target
and Design Download; M14 — Physical I/O Monitoring and Debugging.
