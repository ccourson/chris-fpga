# CFA-M09-SPEC-001 — Diagnostics and Verification

Status: Approved. Target release: v0.9.0.
Depends on CFA-ADR-012 and M01–M08.

## Structured diagnostics and monitoring

The independent src/core/diagnostics.js module wraps an integrated
SimulationEngine without changing simulation behavior.

- createMonitoredSimulation(device, config, options): validates and creates
  a new engine using M08. Configuration or initialization failures throw
  DiagnosticError with a structured diagnostic attached.
- new SimulationMonitor(engine, options): monitors an existing M07 engine.
  Subsequent actions must be performed through the monitor to be observed.
- reset(), applyStimuli(stimuli), step(clockUpdates), run(ticks), getState():
  the usual engine operations. The monitored run invokes and observes each
  tick individually and obeys a configurable batch limit up to 1024 ticks.
  Factory-created monitors cannot exceed their engine's configured limit.
- getDiagnostics(): returns {entries, dropped}. clearDiagnostics() clears
  history and its dropped count, without resetting current contention status.
- setTrace(selectors): configures, clears and optionally starts trace capture.
  getTrace() returns {signals, samples, dropped}.

Diagnostic records contain severity (info, warning, error), code, message,
tick, resource, phase, sequence and action. Tick may be null when configuration
has not initialized. Resource and phase may be null if the originating error
does not identify them. Sequence identifies the monitored action and increases
even when a simulation reset restores tick zero.

Codes include MONITOR_INITIALIZED and SIMULATION_RESET (info),
ROUTING_CONTENTION and IO_CONTENTION (warning), NON_CONVERGENCE,
INVALID_CONFIGURATION, INVALID_STIMULUS, INVALID_CLOCK_UPDATE, INVALID_BATCH
and SIMULATION_ERROR (error). Errors during monitored execution are logged
then rethrown. Non-convergence retains the engine's reported tick, phase
and block ID when available.

A routing net is reported as contested only when its driver list contains
both definite LOW and HIGH values; IOB contention uses M05's contention flag.
Warnings are emitted when a contention condition becomes active, not
repeated at every tick. After the condition clears, recurrence generates a
new warning. An unknown X by itself is not a contention diagnostic.
Unsettled intermediate states after failed actions are not scanned for new
contention or recorded as successful waveform samples.

Diagnostic and trace histories use bounded ring buffers. Limits default
to 256 entries/samples each, independently configurable from 1 to 4096.
When full, the oldest entry is overwritten and dropped is incremented.

## Signal selectors and tracing

Selectors are records {kind, id} or {kind, id, index}, where indexed
logic-element selections use a zero-based index:

| kind | id | index |
|---|---|---|
| pin | IOB ID | — |
| clockSource | clock source ID | — |
| clockSink | clock sink ID | — |
| blockOutput | logic block ID | LE index |
| register | logic block ID | LE index |
| segment | global wire segment ID | — |

The readSignal(state, selector) function returns one exact numeric M01 value,
including X and Z. Missing resources and out-of-range indexes are errors.
normalizeSignalSelector(selector) checks selector structure.

Tracing is opt-in. Factory monitor options accept trace (array of selectors),
traceLimit, diagnosticLimit, maxBatch, and engineOptions (M07 options).
An empty trace list disables capture; a maximum of 256 distinct selectors
is supported. Changing the selector list resets the prior trace and its
dropped count. Selectors are validated against the current device before
the trace is installed.

A sample is {sequence, tick, action, values}, with values in the same order
as the selectors. Trace start includes the current settled state. Samples
are recorded at completed stimulus, reset and clock actions, with each tick
of a monitored run recorded separately. Sequence distinguishes same-tick
actions and resets. No delta-cycle trace or wall-clock timestamps are
generated. Diagnostic and trace snapshots are detached from live storage.

## Versioned verification definitions

The independent src/core/verification.js module supports cfa-verification
documents with schemaVersion 1, name, deviceId, deviceVersion, and steps.

Each step consists of action and optional assertions. Actions:
- reset: reset simulation state.
- stimulus: apply the stimuli record (M07 scalar or multiple external drivers).
- step: advance one tick, with optional clockUpdates record.
- run: advance the specified integer ticks (0–1024).
- assert: inspect the current state without advancing time.

Assertions are {signal: selector, expected: numeric four-state value}.
For example:
```json
{
  "format": "cfa-verification",
  "schemaVersion": 1,
  "name": "Reset pin check",
  "deviceId": "cfa-micro",
  "deviceVersion": "1.0.0",
  "steps": [
    {
      "action": "stimulus",
      "stimuli": {"N0": 1},
      "assertions": [{"signal": {"kind":"pin","id":"N0"}, "expected":1}]
    }
  ]
}
```

The runner validates the test structure, device identity, and every assertion
selector before executing any step. Each run creates an independent M08
engine, with no access to another running simulation. Assertions compare
exact M01 values; X is not a wildcard. Assertion mismatches are recorded and
subsequent steps continue. A failed simulator operation stops the test,
preserves prior completed assertions and includes the structured error.
An invalid configuration, device mismatch, or nonexistent assertion signal
produces a failed result before any test step executes. Malformed test syntax
or structure throws rather than running partial test vectors.

Verification is synchronous and limited to 1024 steps, 4096 total advanced
ticks and 8192 assertions, with a maximum of 1024 ticks per run action.
These are explicit safety limits, not background execution. The user
interface must still use appropriately small batches for large designs.

## JSON API and results

- validateTestDefinition(definition), parseTestJSON(text),
  serializeTestJSON(definition).
- runVerification(device, config, definition, options = {}): executes an
  isolated monitored simulator and returns a structured result.
- validateVerificationResult(result), parseResultJSON(text),
  serializeResultJSON(result).

Result format cfa-verification-result, schemaVersion 1 includes the name,
deviceId, deviceVersion, totalSteps, completedSteps, passed, assertions,
diagnostics ({entries, dropped}) and error (null or structured diagnostic).
Each assertion includes zero-based step and index, simulation tick, signal
selector, expected, actual, and passed. Overall pass requires every step and
assertion to pass with no execution error. Imported results undergo structural
and consistency validation; importing a result does not rerun the test or
prove its authenticity.

## Reference verification

examples/counter4-verification.json programs no hardware itself: it tests the
formal CFA-Micro device using examples/counter4-cfa-micro.json. The vector
checks all four external output pins and all four LB0 registers after reset
and each of sixteen pulses, including rollover. It contains 35 steps and
136 assertions.

```bash
node examples/verify-counter4.js
node examples/verify-counter4.js --json > counter4-result.json
```

The example exits automatically and returns a nonzero exit code on failure.

## Acceptance

Run npm test with Node.js 20 or newer. M09 adds 23 tests covering selectors,
trace limits, reset and same-tick sequencing, definite contention detection,
configuration and execution failures, bounded diagnostics, independent
verification, four-state assertions, JSON round-trip, failed assertions,
non-convergence and result validation. All 124 prior tests remain unchanged.

The browser UI, graphical waveform rendering, browser persistence and
long-term trace storage remain deferred.
