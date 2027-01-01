# CFA-M07-SPEC-001 — Integrated Simulation Engine

Status: Approved. Target release: v0.7.0.
Depends on CFA-ADR-008, CFA-ADR-011 and M01–M06.

## Provisional assembly

The engine combines the M03 logic blocks, M04 routing topology, M05 I/O blocks
and M06 clock network. The device definition remains separate from
programmable configuration. The provisional schema is:

- device.routing: M04 routing device definition.
- device.clocks: M06 clock device definition.
- device.blocks: array of {id, inputs, outputs, clock}. The input and output
  arrays bind each block port index to a compatible M04 port ID, or null for
  disconnected. clock is an M06 sink ID, or null for disconnected.
- device.io: array of {id, data, enable, read}. data and enable bind M04
  routing input (sink) ports; read binds a routing output (driver) port.
  Each field may be null for disconnected.
- config.routing: M04 routing configuration.
- config.clocks: M06 clock configuration.
- config.blocks: array of {id, config}; config is the associated M03 block
  configuration.
- config.io: array of {id, config}; config is the associated M05 IOB
  configuration.

All four device and configuration sections are required; empty assembly
arrays and empty clock networks are permitted where applicable. Block and IOB
IDs must be nonempty, unique strings without whitespace across the assembly.
Every declared block or IOB must have exactly one matching configuration.
The block input and output counts must match the M03 configuration. A non-null
routing port must exist, have the correct direction, and be bound at most once
across the assembly. A non-null clock sink must exist and be bound at most
once; multiple sinks may share an M06 clock source. Remaining unbound routing
ports are permitted (undriven output values default to Z). M08 will formalize
device architecture and comprehensive validation.

The complete example is examples/counter4.json, containing both the device
and its programming.

## Global delta cycles

The coordinator resolves the current block outputs and IOB readback drivers
through the static M04 electrical nets. Each global delta uses one shared
routing snapshot. Blocks whose routed input vectors have changed or whose
local state is unsettled are evaluated using M03's bounded local settling.
IOBs are evaluated when their routed data/enable or external drivers change.
New selected block outputs and IOB readback values become visible to the
routing fabric on the next delta. If no published values change, the fabric
has settled. Unknown X-valued fixed points are valid settled four-state states.

M07 recomputes the routing snapshot each global delta and skips unaffected
components. It is a deterministic event/dirty-input simulation model;
fine-grained scheduling and optimization can be refined later.

A local block may fail to settle for its current fixed routed inputs. The
coordinator reports this immediately, identifying the block; it does not
speculate on whether a later upstream change could stabilize that loop.
Every local evaluation retains its original M03 64-iteration limit.

## Clock ordering

The engine settles external stimuli and combinational logic before advancing
a tick. It then advances every M06 clock source simultaneously, samples all
blocks from the same settled routing snapshot and new clock values, commits
all blocks, and settles again. No block may observe another block's new
registered output until all blocks have sampled. The initial tick-zero clock
baseline is established using a sample/commit after initial settling; because
M02 clock histories start X, this generates no active edge.

## Public API

- new SimulationEngine(device, config, {maxDelta = 64, maxBatch = 1024} = {}):
  validates the provisional assembly, constructs independent components and
  initializes tick zero. maxDelta and maxBatch must be positive integers no
  greater than 1024. Initial non-convergence throws SimulationError.
- reset(): clears external drivers, restores component initial state, settles,
  establishes clock baselines, settles again, and returns a fresh snapshot.
  This is simulator initialization, not a synchronous hardware reset.
- applyStimuli(stimuli = {}): accepts a record mapping IOB IDs to one numeric
  M01 signal or a dense array of numeric driver signals. An empty array releases
  all external drivers for that pad. Omitted pads retain their previous drivers.
  All updates are validated before mutation and published against the preceding
  pad data/enable snapshot before combinational settling. Returns a snapshot
  without advancing time; the output pin and receiver state remain inspectable.
- step(clockUpdates = {}): accepts optional manual clock updates as in M06,
  settles pre-clock, advances one tick, samples/commits all registers and
  settles post-clock. Returns a fresh snapshot.
- run(ticks): runs zero through maxBatch ticks with currently held stimuli
  and no additional manual updates; returns the final snapshot, not an
  accumulating waveform history. A failure stops the batch immediately.
- getState(): returns tick, settled, phase, iterations, error, clocks,
  blocks, io, routing. Blocks and pads are keyed by assembly ID; their states
  use their respective M03/M05 interfaces. Routing is an M04 snapshot of current
  published driver values; clock state is the M06 snapshot. Returned snapshots
  do not mutate the simulation.

## Non-convergence and execution safeguards

SimulationError has code NON_CONVERGENCE and fields tick, phase, iterations,
resource and localIterations. Phases include initialize, stimulus,
pre-clock and post-clock. For a global settling failure the resource and
local iteration count are null; local failures identify the logic block.

A failed pre-clock settling operation does not advance clocks or commit
registers. A failed post-clock settling operation retains the advanced tick
and completed register commits. A failed stimulus operation retains the
requested external driver changes. In each case settled=false and the most
recent non-convergence metadata is exposed in getState. Inspection can
show intermediate values from the failed delta (not a stable circuit).
The caller may change external stimuli to restore convergence or reset the
engine; no automatic retry, state rollback or background task is performed.
If a locally unstable circuit cannot be recovered with the new upstream
stimulus in the current delta, reset before continuing.

Batches are synchronous and bounded by a hard 1024-tick ceiling; the
global delta limit is configurable up to 1024 (64 by default). Large devices
can still take measurable time per batch. Future UI execution must use short
batches and explicit stop controls, not continuously running loops.

## Verification

Run npm test with Node.js 20 or newer. The 16 M07 tests cover the complete
virtual-pin four-bit synchronous counter, global routing chains, simultaneous
cross-block register updates, independent clock domains, global and local
non-convergence, clock failure phases, pad contention, bidirectional IOB
readback, reset/replay, bounded execution, atomic invalid stimuli and assembly
validation. All 91 previous tests are retained.

To run the bounded reference counter:
```sh
node examples/counter4.js
```
The example displays reset zero, counts 1 through 15, displays rollover zero,
then exits. Formal device validation remains deferred to M08, diagnostic and
waveform infrastructure to M09, and the browser interface to M10.
