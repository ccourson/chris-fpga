# CFA-M05-SPEC-001 — Input/Output Blocks

Status: Approved. Target release: v0.5.0.
Depends on CFA-ADR-006 and M01–M04.

## Configuration

One I/O block represents a single virtual external pad and its internal
data-out, output-enable and data-in paths. Its configuration is separate from
runtime stimuli and has two required fields:

| Field | Values |
|---|---|
| mode | input, output, bidirectional |
| enableMode | always, disabled, signal |

Example:

```json
{
  "mode": "bidirectional",
  "enableMode": "signal"
}
```

Input mode disables the pad's internal output driver regardless of enableMode.
Output mode disables the fabric receiver regardless of the pad's resolved
value. Bidirectional mode enables both paths; the output driver still obeys
the configured enable mode.

## Runtime signals and resolution

The effective output enable is LOW for input mode or disabled enable mode,
HIGH for always enable mode, and the supplied output-enable signal for signal
mode. The internal driver's pad value is computed with the M01 triState
function, preserving all its four-state behavior (including Z data when
the enable is unknown).

The external environment provides zero or more external driver values.
All external drivers and the internal driver are resolved together with M01
driver resolution. The result is the physical-model pad value. The receiver
returns that pad value in input and bidirectional modes, and Z in output mode.
A bidirectional receiver therefore observes both external stimuli and its own
transmission. Z is preserved on a disconnected or undriven pad, not converted
to X by the receiver; downstream logic performs its own M01 normalization.

The external driver list and its resolved value are separately observable.
The contention flag is true only if at least one definite LOW and one definite
HIGH driver are present, including contention among external drivers.
A resulting X alone is not proof of contention. An unknown enable or unknown
driver may imply possible contention, which is not classified as definite.

## Public API and implementation conventions

- validateIOConfig(config): validates required mode and enableMode and returns
  an immutable normalized record.
- new IOBlock(config): constructs an independent pad model.
- getConfig(): returns the frozen normalized configuration.
- evaluate(stimulus = {}): evaluates without retaining runtime state. The
  stimulus object accepts fabricData (default Z), outputEnable (default X),
  and externalDrivers (default empty array). Each present signal must be a
  numeric M01 value; the external driver array must be dense.
- The evaluation returns a fresh record containing fabricData, outputEnable,
  effectiveEnable, externalDrivers (copied), externalDrive (resolved external
  drivers), internalDrive (internal pad driver), pin (resolved pad),
  fabricInput (internal receiver output), and contention (boolean).

Invalid configurations and invalid stimuli throw errors. Inputs are validated
even when a mode disables the path. Omitted or undefined stimulus properties
use the documented defaults. The model has no clock, retained value or
propagation delay.

For future global integration, represent the IOB's readback as an output
driver port in M04, and its fabricData and signal-mode outputEnable as input
sink ports. M05 validates this connection manually in a test; automatic
coordination and global combinational settling are deferred to M07. Perimeter
resource locations and legal I/O routing assignments are deferred to the
device definition milestone.

## Verification

Run npm test with Node.js 20 or newer. M05 includes 14 tests covering all
576 combinations of modes, enable modes, data, enable and a single external
driver; all triples of external drivers and their permutations; input/output
isolation, bidirectional readback, high impedance, definite contention,
unknown enables, configuration and stimulus validation, snapshot independence,
and manual end-to-end I/O with M03 and M04. All 60 prior tests are retained.

Electrical strength, voltages, pad timing and analog/transient behavior are
out of scope.
