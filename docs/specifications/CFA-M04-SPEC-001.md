# CFA-M04-SPEC-001 — Global Interconnect

Status: Approved. Target release: v0.4.0.
Depends on CFA-ADR-005 and M01–M03.

## Routing device resources

A routing device definition describes available hardware independently of its
programming. It contains:

- segments: array of {id, orientation}; orientation is horizontal or vertical.
- switchBoxes: array of {id, switches}; each switch is {id, a, b} where a
  and b identify two distinct segments. Switches are bidirectional.
- connectionBoxes: array of {id, ports}; each port is
  {id, direction, segments}. direction is input (sink) or output (driver);
  segments lists the allowed candidate segments for that port.

Resource IDs are nonempty strings without whitespace, globally unique within
the definition. The definition must contain at least one segment.
Boxes may be empty; every defined connection-box port needs at least one
distinct candidate segment. Segment references must exist. M04 models logical
orientation and connectivity; geometry, channel widths, coordinates and physical
adjacency are deferred to the device architecture milestone.

## Programming configuration

A configuration contains enabledSwitches (array of switch IDs) and connections
(array of {port, segment}). Only defined switches and allowed port-to-segment
connections can be selected. Unlisted switches are open, unlisted ports are
disconnected, and each port can select at most one segment in M04. Fan-out and
many-to-one routing are formed using enabled switches and multiple ports on
the same electrical net. Duplicate switch selections and port connections
are rejected.

Example:

```json
{
  "device": {
    "segments": [
      {"id": "H0", "orientation": "horizontal"},
      {"id": "V0", "orientation": "vertical"}
    ],
    "switchBoxes": [
      {"id": "SB0", "switches": [{"id": "S0", "a": "H0", "b": "V0"}]}
    ],
    "connectionBoxes": [
      {"id": "CB0", "ports": [
        {"id": "LB0.out0", "direction": "output", "segments": ["H0"]}
      ]},
      {"id": "CB1", "ports": [
        {"id": "LB1.in0", "direction": "input", "segments": ["V0"]}
      ]}
    ]
  },
  "config": {
    "enabledSwitches": ["S0"],
    "connections": [
      {"port": "LB0.out0", "segment": "H0"},
      {"port": "LB1.in0", "segment": "V0"}
    ]
  }
}
```

## Electrical nets and runtime resolution

Enabled switches join segments into connected components using an iterative
union-find algorithm. Each component is one electrical net; its stable ID is
the lexicographically smallest segment ID in that net. Closed switch cycles
are valid wiring, not oscillating logic.

All connected output ports are drivers on that net, and all connected input
ports read the net value. For each resolution call, reduce the current driver
values with the M01 driver-resolution function. Missing output driver values
default to Z, supplied values on disconnected output ports are ignored, and
disconnected input ports read Z. An undriven net reads Z. Opposing binary
drivers resolve to X, and X drivers follow M01 resolution semantics.
Any unknown driver port, input port used as a driver, or invalid four-state
signal is rejected even if disconnected.

One resolution call resolves every net without iterative propagation or
retaining values from prior calls. The integrated simulation engine will
coordinate combinational settling across logic blocks and routing. This
milestone contains no global clock model, automatic routing or physical
delay model.

## Public API

- validateRoutingDevice(device): returns an immutable, normalized copy of
  the available routing resources.
- validateRoutingConfig(device, config): validates references and returns
  an immutable, normalized programming configuration.
- new GlobalInterconnect(device, config): validates both and constructs the
  connected electrical nets once. A different configuration requires creating
  a new instance; there is no in-place reconfiguration during resolution.
- getTopology(): returns frozen device and config records plus detached net
  snapshots {id, segments, outputs, inputs}.
- resolve(drivers = {}): accepts a record mapping output port IDs to numeric
  M01 signal values. Returns detached records {segments, inputs, nets};
  segments maps segment IDs to values, inputs maps all declared sink ports
  (including disconnected ports) to values, and each net is
  {id, segments, drivers, inputs, value} with drivers an array of
  {port, value}. Omitted driver values appear as Z in the net snapshot.

Definitions, selected switches, connections, and inspection lists are sorted by
ID for deterministic results. Caller changes to supplied definitions, config,
or runtime snapshots cannot affect a constructed network.

The route schema, one-segment-per-port constraint, canonical net IDs,
missing-driver handling and public API are implementation conventions
introduced in M04, not limitations on future device architectures.

## Verification

Run npm test with Node.js 20 or later. M04 includes 17 tests covering
multi-segment routing, disabled and bidirectional switches, connection
selection, fan-out, all sixteen two-driver combinations, open and cyclic
routes, ordering independence, immutable configuration, validation,
a 2,048-segment channel chain and manual routing between M03 logic blocks.
All 43 prior tests are retained.
