# CFA-M06-SPEC-001 — Clock Distribution

Status: Approved. Target release: v0.6.0.
Depends on CFA-ADR-007 and M01–M05.

## Dedicated clock resources

A clock device definition contains sources (array of clock source IDs) and
sinks (array of clock sink IDs, normally identifying the logic blocks).
IDs are nonempty strings without whitespace and unique across these resources.
Each sink may connect to at most one source; a source can drive arbitrarily
many declared sinks. An unconnected sink reads Z. An empty clock network is
valid for purely combinational devices.

Clock configuration is separate from the device definition. It contains
sources (one configuration per declared source) and connections (array of
{sink, source}). All IDs must exist. Multiple connections to the same sink,
duplicate source configurations and omitted source configurations are rejected.

Example:

```json
{
  "device": {
    "sources": ["CLK0", "CLK1"],
    "sinks": ["LB0", "LB1", "LB2"]
  },
  "config": {
    "sources": [
      {"id": "CLK0", "mode": "manual", "initial": 0},
      {"id": "CLK1", "mode": "periodic", "lowTicks": 2, "highTicks": 3}
    ],
    "connections": [
      {"sink": "LB0", "source": "CLK0"},
      {"sink": "LB1", "source": "CLK1"},
      {"sink": "LB2", "source": "CLK1"}
    ]
  }
}
```

## Clock sources and timing

Simulation time is a nonnegative safe integer tick, beginning at tick 0.
The network has no wall-clock timers, jitter, propagation delays or skew.

Manual sources start with a configured four-state initial value (default
LOW). Their input value persists until replaced by an explicit manual update.
Periodic sources start LOW. They require positive safe integer lowTicks and
highTicks; their sum must also be a safe integer. The period is
lowTicks + highTicks. For tick t, the source is LOW if
t modulo period is less than lowTicks, otherwise HIGH.
Different frequencies and duty cycles can be configured independently.

Every step increments time by one tick and installs all new source values
simultaneously. Optional manual updates apply at the new tick. Edges are the
strict 0-to-1 and 1-to-0 transitions implemented by M01. Four-state
transitions involving X or Z are not clock edges. The initial/reset state
reports previous equal to current so it has no edges. Consumers must establish
the initial clock baseline before delivering the first advanced tick.

Clock-sink values and edge flags are identical to their selected source; a
disconnected sink always returns Z-to-Z with no edges. The current M03 logic
block accepts one shared clock per block, while individual LEs still choose
their rising or falling edge in their own configurations.

## Public API

- validateClockDevice(device): validates and returns an immutable normalized
  definition.
- validateClockConfig(device, config): validates and returns an immutable
  normalized configuration.
- new ClockNetwork(device, config, {maxBatch = 1024} = {}): constructs a
  separate network, initialized at tick 0. maxBatch is a positive safe
  integer no greater than the hard limit MAX_CLOCK_BATCH (1024 ticks).
- getTopology(): returns frozen device and config records.
- getState(): returns a detached snapshot {tick, sources, sinks}. Sources and
  sinks are records keyed by ID. Each entry contains {previous, value,
  rising, falling} describing the most recent tick.
- step(manualUpdates = {}): validates an optional record mapping manual source
  IDs to M01 numeric signal values, advances one tick and returns the snapshot.
  Unspecified manual sources retain their values. Updates to periodic or
  unknown source IDs are rejected.
- run(count): advances count ticks without manual updates and returns an array
  of per-tick snapshots, in order. Count is an integer from zero to maxBatch.
  This synchronous bounded helper does not schedule itself or drive attached
  registers; applications must consume individual ticks for coordinated
  simulation. M07 will perform that orchestration.
- reset(): returns to tick 0, restores initial source states and returns the
  initial snapshot without generating edges.

Invalid stimuli and batch requests are rejected before advancing time.
Safe-integer time overflow is rejected. Definitions and connections are
normalized in ID order, and returned runtime snapshots cannot mutate network
state. The manual source default, periodic LOW phase and 1,024-tick hard batch
ceiling are implementation choices to make time and execution predictable.

## Verification

Run npm test with Node.js 20 or newer. M06 includes 17 tests covering all
sixteen manual four-state transitions, periodic asymmetric timing, independent
sources, simultaneous updates, fan-out, disconnected sinks, bounded batches,
configuration and stimulus validation, reset/replay determinism, immutable
topology, detached snapshots and an actual M03 block clocked on rising and
falling edges. All 74 previous tests remain unchanged.

The complete global simulation engine and automatic delivery of clock events
to logic blocks are deferred to M07.
