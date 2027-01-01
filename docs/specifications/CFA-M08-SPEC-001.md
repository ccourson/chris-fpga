# CFA-M08-SPEC-001 — Device and Configuration Validation

Status: Approved. Target release: v0.8.0.
Depends on CFA-ADR-009, CFA-ADR-010 and M01–M07.

## CFA-Micro v1.0.0 physical resource definition

The canonical device is devices/cfa-micro-v1.0.0.json.
The device ID is cfa-micro and the architecture version is 1.0.0.

| Resource | Count |
|---|---:|
| Logic block array | 2 x 2 |
| Logic blocks | 4 |
| LUT4s and DFFs | 16 each |
| Data inputs per block | 8 |
| Data outputs per block | 4 |
| Tracks per channel | 4 |
| Horizontal segments | 24 |
| Vertical segments | 24 |
| Switch boxes | 9 |
| Programmable switches | 88 |
| Connection boxes | 12 |
| Routing ports | 72 |
| Perimeter I/O blocks | 8 |
| Global clock sources | 2 |
| Clock sinks | 4 |

Coordinates are zero-based, with x increasing east and y increasing south.
Logic blocks occupy the grid cells. Horizontal channel segments run from
(x,y) to (x+1,y), and vertical segments run from (x,y) to (x,y+1). Each
segment has one of four track indices. Switch boxes occupy grid vertices;
the canonical device contains a programmable bidirectional switch for each
pair of incident segments on the same track. No cross-track switches are
provided at a vertex. The canonical connection box for each logic block
allows every port to select any one of its sixteen bordering track segments.
Each perimeter IOB allows its three ports to select from the four tracks
along its own boundary edge. Configuration can leave any routing port open.
These are ideal logical resources with no physical delay or geometry timing.

## Versioned device JSON

The root fields are:
- format: "cfa-device".
- schemaVersion: 1 (integer).
- id: device identifier.
- version: architecture version in numeric major.minor.patch form.
- architecture: columns, rows, tracksPerChannel, logicElementsPerBlock,
  dataInputsPerBlock, lutInputs, ioBlocks, clockSources.
- routing, clocks, blocks, io: formal M07 assembly sections enriched with
  physical layout and ownership.

Schema version 1 supports uniform rectangular LUT4 grids. Each routing
segment adds x, y and track; each switch box adds x and y; each connection box
adds owner (block or IOB ID). Each logic block adds x and y; each IOB adds
side (north/south/west/east) and index along that side. The remaining fields
use M04/M06/M07 resource formats. See the canonical JSON for the full model.

The schema permits other uniform rectangular device sizes, track counts,
per-block capacities and supported perimeter pin counts. The initial
CFA-Micro device has all eight boundary positions populated. A different
device family may populate a subset; every occupied position must be unique.
The complete segment and switch-box position grids are required, but a
different device may expose only a subset of legal switches and candidate
port connections. Architecture identity/version must be updated by the
device author whenever the underlying hardware definition changes; M08
validates the supplied pair but does not maintain a registry or hash of
all previously issued definitions.

## Versioned configuration JSON

The root fields are:
- format: "cfa-configuration".
- schemaVersion: 1 (integer).
- deviceId and deviceVersion: exact intended device identity/version.
- routing, clocks, blocks, io: the M07 programming sections.

JSON configuration stores only programming, not external stimuli, clock
tick, transient signal values, registers or trace history. All available
blocks, IOBs and clock sources require exactly one configuration; unused
resources can be configured inactive and left disconnected. LUT values,
local route selectors, clock timing, output-enable modes and global
programmed connections retain their underlying M01–M06 semantics.

## Validation

Before activating a configuration, validate:
- Format, integer schema version, device identity and architecture version.
- Safe integer dimensions, declared resource capacity and complete grid counts.
- Unique device resource IDs, positions, and legal geometry.
- Switch endpoints meet at the switch-box vertex and share one track.
- Each block has its declared uniform data-input and LE-output capacity, and
  each clock sink is bound to exactly one block.
- Each block/IOB has one connection box, with its complete uniquely bound
  routing ports, correct direction and legal adjacent candidate segments.
- All M04 route references and M06 clock assignments are legal.
- Each configured block matches its full device capacity; LUT, mode, local
  routing, reset and I/O enable settings are valid according to core validators.
- Every device resource requiring a configuration has one, and no unknown
  resource receives a configuration.

The validators are JavaScript, independent of DOM and external dependencies.
They return normalized, deeply immutable copies. Unknown extra properties
are dropped during normalization; schema version and required fields are
validated explicitly. The order of indexed block ports and LE configurations
is preserved; named resource lists are canonicalized by ID.

## Public API (src/core/device-model.js)

- validateDevice(device): validates and normalizes the versioned definition.
- validateConfiguration(device, config): validates the definition and its
  matching programming configuration, without running the simulation.
- parseDeviceJSON(text): parses JSON and validates device.
- parseConfigurationJSON(device, text): parses JSON and validates programming.
- serializeDeviceJSON(device): validates and exports normalized device JSON.
- serializeConfigurationJSON(device, config): validates and exports normalized
  programming JSON (no runtime data).
- createSimulationEngine(device, config, options): validates both documents
  before constructing the M07 engine. A structurally valid configuration
  can still fail to converge at runtime, reported by the existing
  SimulationError mechanism.

Invalid JSON syntax throws SyntaxError; invalid formats, compatibility,
resource references or values throw TypeError. The validation/factory calls
do not change an existing simulation or mutate the supplied documents.
The low-level M07 SimulationEngine constructor still accepts its unversioned
assembly format, but rejects versioned documents to prevent accidentally
bypassing M08; use createSimulationEngine for formal documents.

## Formal counter experiment

The example examples/counter4-cfa-micro.json configures LB0 as a four-bit
synchronous counter using local register feedback and the actual canonical
device routing. CLK0 drives LB0. N0 is an external reset pin. The output pins
are wired as follows:

| Bit | Pin |
|---|---|
| Q0 | N1 |
| Q1 | W0 |
| Q2 | W1 |
| Q3 | S0 |

Five independent nets carry the reset and four outputs; four programmed
switches connect the necessary segments. The remaining blocks and IOBs are
configured but not used. Run:

```sh
node examples/counter4-cfa-micro.js
```

The script resets the device, counts 0 through 15, rolls over to 0 and exits.

## Verification

Run npm test with Node.js 20 or newer. M08 includes 17 tests covering canonical
resource counts, JSON round-trip, compatibility, immutable configuration,
order independence, geometry, capacities, routing and clock legality,
failure isolation, alternate uniform-grid device models, runtime-state
exclusion, two counter rollovers and the effect of opening a real routing
switch. All 107 previous tests remain unchanged.

M09 will introduce standardized diagnostics, signal tracing and verification.
