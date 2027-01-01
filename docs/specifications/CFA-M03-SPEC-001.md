# CFA-M03-SPEC-001 — Logic Block Simulation and Local Interconnect

Status: Approved. Target release: v0.3.0.
Depends on M01, M02 and CFA-ADR-004 revision 2.

## Configuration and local routes

The initial CFA-Micro profile uses 8 block data inputs and 4 elements.
`inputCount` defaults to 8; the length of the required `elements` array
determines the element count and therefore the number of outputs. Indexes
are zero-based. Each element is described by an M02 `logic` object,
exactly four `inputs` route strings (I0 through I3), and a required
`reset` route string.

| Route | Source |
|---|---|
| input:0, input:1, ... | External data input |
| le:0, le:1, ... | Selected output of a local logic element |
| 0 | Logic low |
| 1 | Logic high |
| Z | High-impedance disconnected source |

All route values are strings, including constants. Route indexes must be
within the configured resource counts. Reset can select any of the same
sources. Use route "0" when no hardware reset is needed. The block clock
is provided separately as a four-state signal and is shared by all LEs.
Each LE retains its own rising/falling edge and reset-value configuration.

Example of a two-element block with a registered pass-through and inverter:

```json
{
  "inputCount": 2,
  "elements": [
    {
      "logic": {
        "lut": "0xAAAA", "outputMode": "registered",
        "clockEdge": "rising", "resetValue": 0
      },
      "inputs": ["input:0", "0", "0", "0"],
      "reset": "input:1"
    },
    {
      "logic": {
        "lut": "0x5555", "outputMode": "combinational",
        "clockEdge": "rising", "resetValue": 0
      },
      "inputs": ["le:0", "0", "0", "0"],
      "reset": "0"
    }
  ]
}
```

Configuration is validated, normalized and deeply frozen, separate from
runtime state. A zero-input constant-only block is supported.

## Execution

Each delta cycle reads one shared snapshot of all selected LE outputs.
Every LE evaluates its routed LUT inputs from that snapshot. If the selected
outputs remain unchanged after evaluation, the block has settled; all LUTs
have evaluated against stable sources. An X-valued fixed point is treated as
settled, not necessarily known or physically stable.

The default settling limit is 64 evaluations per phase and may be overridden
with a positive integer. A limit of N allows at most N evaluations, including
the evaluation that confirms convergence.

The clock step sequence is:
1. Set external data inputs and settle combinational logic.
2. Resolve all LUT and reset routes from the settled output snapshot.
3. Sample all logic elements.
4. Commit all registers and clock histories.
5. Settle combinational logic again.

No wall-clock timers, continuously running loops, physical delays or DOM
dependencies are used.

## Public API

- validateBlockConfig(config): returns an immutable normalized configuration;
  rejects malformed LE configurations, missing routes and invalid indexes.
- new LogicBlock(config, { maxIterations = 64 } = {}): creates an independent
  block with X inputs and reset M02 runtime states.
- evaluate(inputs): validates the input array, performs bounded combinational
  settling and returns selected outputs; does not sample the clock.
- sample(inputs, clock): validates stimuli, settles, and stages all LE samples.
  Returns the settled pre-commit outputs.
- commit(): commits any pending LE samples and returns the selected outputs
  without settling; no-op when no sample is pending. This split phase supports
  future coordination across blocks. Call evaluate after committing.
- step(inputs, clock): combines sample, commit and post-clock settling.
- getOutputs(): returns a fresh array of selected LE outputs in index order.
- getState(): returns a detached snapshot of inputs, outputs, per-LE state,
  settled flag, pending flag and the most recent settling iteration count.
- reset(): clears pending samples, resets all elements, and restores external
  inputs to X; combinational logic settles on the next evaluate or sample call.

Inputs must be a dense array of exactly inputCount M01 values. Invalid stimuli
are rejected before mutation. Sampling or evaluating again while a sample
is pending is rejected; reset abandons pending samples.

## Non-convergence

NonConvergenceError includes code NON_CONVERGENCE, phase (evaluate, pre-clock,
or post-clock), iterations and the last output snapshot. The block exposes
settled=false and its last evaluated state. A pre-clock failure does not
commit clock or register changes; a post-clock failure leaves the completed
clock and register commits intact. A caller must explicitly inspect, change
stimuli, or reset following a failure; no rollback or background retry occurs.

M03 intentionally does not model multi-driver global routing. Unknown fixed
points are not reported as oscillations unless the bounded evaluation actually
fails to settle.

## Verification

Run npm test with Node.js 20 or later. The 17 M03 tests cover initial resource
counts, route types and configuration validation, forward/backward cascades,
snapshot semantics, register sampling/commitment, separate reset routing,
two complete four-bit counter rollovers, pre/post-clock convergence failures,
bounded recovery, X-valued fixed points, reset and cross-block simultaneous
sampling. All 26 M01/M02 tests remain unchanged.
