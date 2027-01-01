# CFA-M10-SPEC-001 — Browser User Interface

Status: Approved. Target release: v0.10.0.
Depends on CFA-ADR-013 and M01–M09.

## Startup and deployment

The repository root index.html is a static Chris FPGA Studio workbench.
Serve the repository root over HTTP (not file://), for example:

```sh
python3 -m http.server 8000
```

Open http://localhost:8000/ in a modern browser supporting ES modules,
module Web Workers and structuredClone. No backend, external CDN, component
framework or npm installation is required. Relative resource paths support
static subdirectory hosting such as GitHub Pages. The application fetches the
formal CFA-Micro v1.0.0 definition, its counter configuration and the M09
verification vector on startup. The simulator is initialized at tick zero
and starts stopped, with unknown registers as defined by M02/M07.

## Workbench

- FPGA fabric: coordinate-based SVG representation of actual M08 block,
  channel, switch-box and IOB resources. Individual tracks are geometrically
  distinguished and colored by resolved signal value; Z uses a dashed wire.
  Logic elements, blocks, switch boxes, connection boxes and pins can be
  inspected using the diagram and/or keyboard-accessible resource selectors.
- Resource inspector: shows active runtime state and edits draft programming.
  LE controls include LUT truth table, combinational/registered mode, clock
  edge, reset value, four local input selectors and reset selector.
  The graphical LUT editor shows the settled active input values and sources
  and all sixteen addresses in I3 I2 I1 I0 order. A solid outline identifies
  a single active address; dashed outlines identify compatible addresses
  when inputs contain X or Z. Highlighting is withheld in unsettled state
  or when the selected element's draft input routes differ from active routes.
  The truth-table bits, numeric field and common-function presets are synced
  to the draft. Active values remain unchanged until transactional Apply;
  invalid numeric input disables bit toggles until corrected. The active
  LUT result is always reported by the engine, not by the editor.
  Logic block controls select the clock source; routing controls enable
  switches and select legal port-to-segment connections.
  IOB controls select mode and enable mode; clock controls select manual
  initial value or periodic low/high durations.
- Virtual I/O: all eight physical pins show resolved values and active modes.
  The I/O inspector applies external 0, 1, X or releases all drivers (Z).
  The quick counter-reset buttons drive N0 high or low. Stimulus changes are
  allowed while stopped, not during automatic execution or a pending command.
- Trace: M09 selected signal history is rendered as digital waveforms.
  LOW/HIGH are distinct levels; X and Z use distinct color/dash styles.
  The default counter trace contains CLK0, N0, N1, W0, W1 and S0.
  Select additional pins, clocks, outputs, registers or wires, clear trace,
  or restore defaults. The workbench supports up to 16 selected signals,
  retains 256 samples, and shows the latest 48 actions at once. Changing the
  selection reinstalls and clears the trace as specified in M09.
- Diagnostics and verification: display the monitored engine's structured
  diagnostics and execute the formal M09 counter verification against the
  active configuration in an independent simulator. Failed candidate config
  validation is displayed in a notice without replacing the active monitor.
  Verification may fail normally if counter programming has been edited.

Runtime values are supplied by the worker's engine and monitor. The UI only
presents values and sends control or configuration requests; it does not
implement alternate FPGA simulation logic.

## Worker boundary

src/ui/worker.js receives request-ID-tagged commands and delegates to
WorkbenchWorker (src/ui/worker-core.js), which owns the active engine.

Commands: initialize, apply, step, pulse, runTick, reset, stimulus, trace,
verify and snapshot. Responses include the request ID, success or error,
runtime snapshot, bounded traces and diagnostics. Successful initialization
and apply additionally return the normalized active configuration. Verify
returns the separate verification result without changing active runtime
state.

Only one request can be outstanding. The main UI maintains a draft copy,
with Apply and Discard controls. Edits do not affect the active configuration.
Apply is only available while stopped and creates a separately validated
candidate engine; it replaces the old instance only after successful
initialization. Invalid drafts leave the original simulation and trace
intact. A successful application resets time and runtime state to tick zero.
Run and stimulus operations are disabled while an unapplied draft exists.

## Clock and execution controls

- Step advances one simulation tick, retaining held manual clock values.
- Pulse sends a manual LOW tick then a manual HIGH tick to the selected
  clock, with both ticks traced. It is disabled for periodic clocks.
- Run alternates the selected manual clock on successive ticks, or simply
  advances time if a periodic source is selected. The rate selector offers
  2–32 ticks per second, subject to how quickly the worker completes each
  tick. Only a single tick is sent at a time; no backlog accumulates.
- Stop cancels the next scheduled timer and prevents rescheduling. One
  already-issued tick may finish before the stopped state is displayed.
- Reset restores M07 simulator initialization (not a synchronous hardware
  reset). Clock source selection and configuration controls require stopped
  execution.

The RunLoop has an explicit generation token, cancellation and pending flag.
An in-flight completion from an older generation cannot restart a stopped
loop. Worker errors halt execution. A 15-second command watchdog terminates
an unresponsive worker, reports an error, and requires page reload rather
than allowing an indefinite wait. No persistent execution runs in the
simulation core or worker. The main thread remains available to cancel
scheduling even during simulation or verification.

## First experiment

1. At startup, pins are unknown until the hardware reset is sampled.
2. Set N0 to 1 using the quick reset control; Pulse CLK0 once (counter becomes 0).
3. Set N0 to 0 to release reset.
4. Pulse again to count manually, or Run and Stop to count automatically.
5. Verify counter runs the independent 35-step, 136-assertion test.
6. Inspect the four physical output pins N1 (Q0), W0 (Q1), W1 (Q2), S0 (Q3).

## Verification

Run npm test with Node.js 20+. Sixteen new tests verify the asynchronous
run-loop cancellation and error paths, worker initialization, real counter
clock and reset, transactional draft activation, periodic clock operation,
independent verification, tracing, and the worker message protocol in an
isolated Node worker thread, LUT editor event wiring, all 256 four-state
input patterns, and live address resolution across a full counter cycle.
All 147 previous tests are retained.

A simulated-DOM interaction smoke check additionally exercised initialization,
counter controls, stop, draft rejection and application, clock editing,
verification and waveform rendering functions. The build environment's
Chromium executable was unavailable; real browser visual/layout testing
remains a local Chromebook acceptance step. No persistent storage, project
import/export, HDL synthesis, or automated placement/routing is included.
Project persistence and portability follow in M11.
