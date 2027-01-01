# CFA-M12-SPEC-001 — Portable C++ FPGA Engine

Status: Approved. Target release: v0.12.0.
Depends on M01–M09 simulation semantics, M08 formal CFA-Micro v1.0.0 device,
and M11 portable project wrapper. Does not replace the browser engine.

## Architecture and scope

`src/native/cfa_engine.hpp` and `.cpp` implement the fixed CFA-Micro profile:
4 logic blocks, 4 LUT4 elements per block, 8 block inputs, 48 channel segments,
88 switches, 72 connection-box ports, 8 perimeter I/O blocks, 2 clock sources.
The native core is C++11, uses fixed-size arrays and standard integer types,
and has no heap allocation, exception, RTTI, threading, filesystem, JSON parser,
wall-clock, Arduino, or OS dependency. It is not a cycle-accurate physical FPGA.

`tools/generate-native-profile.js` derives native topology arrays and a profile
fingerprint from the normalized formal device JSON. Run it with `--check` to
verify reproducibility. The profile fingerprint is CRC32 of the UTF-8 normalized
device JSON. Segment, switch and port indexes use ascending IDs; blocks, pins
and clock sources use normalized device order (ascending IDs). The profile is
fixed to CFA-Micro v1.0.0, not a general-purpose device loader. Revisions require
a regenerated profile and a compatible format/version. CRC32 detects accidental
corruption/mismatch, not malicious substitution or authentication.

The host-side, browser-compatible `compileProgram(device,configuration)` in
`src/native/program.js` uses M08 validation, rejects unrecognized topology,
and encodes the native program. The host CLI
`node tools/compile-native-program.js CONFIG_OR_PROJECT.json OUTPUT.cfap`
accepts the raw M08 configuration or the configuration member of an M11
version-one project; project metadata is not part of the hardware program.
The native target validates program structure independently before installation.

## CFAP v1 wire image

Exactly 272 bytes; unsigned fields; multi-byte fields little-endian. Do not
serialize the C++ Program struct or use its ABI layout on the wire.

| Offset | Size | Contents |
|---:|---:|---|
| 0 | 4 | ASCII `CFAP` |
| 4 | 1 | Program format version (1) |
| 5 | 4 | Topology fingerprint (0xfcaa6650) |
| 9 | 11 | 88 switch enable bits; bit 0 first |
| 20 | 72 | One segment index per sorted port, 255 disconnected |
| 92 | 128 | 16 logic-element records, 8 bytes each, block then LE order |
| 220 | 8 | I/O flags in pin order |
| 228 | 36 | Two clock records, 18 bytes each |
| 264 | 4 | Clock source index per block, 255 disconnected |
| 268 | 4 | CRC32 (IEEE) over bytes 0–267 |

LE record: 2-byte LUT, flags byte (bit 0 registered, bit 1 falling edge, bit 2
reset value, all other bits zero), four route bytes I0–I3, then reset route.
Route codes: 0 constant low, 1 high, 3 disconnected, 0x10–0x17 block input,
0x20–0x23 local LE output. I/O flags: mode bits 1:0 (0 input, 1 output,
2 bidirectional), enable bits 3:2 (0 always, 1 disabled, 2 signal), other bits
zero. Clock record: mode (0 manual, 1 periodic), initial signal (0/1/X/Z for
manual, 0 for periodic), 8-byte low ticks, 8-byte high ticks (zero for manual,
positive for periodic). Period sum and ticks limited to JavaScript's maximum
safe integer, 2^53−1. Invalid length, magic, version, checksum, fingerprint,
port segment, route, flags, clock or duration rejects the entire program.

## Native runtime API

- `Engine::load(bytes,length)`: decode, validate, construct nets, initialize a
  candidate and replace the previous engine only on success. Resets runtime.
- `reset()`: clears external drives, initializes LUTs/registers and establishes
  strict clock history, with tick zero.
- `applyStimuli(updates,count)`: atomic validated updates to at most eight pins;
  each pin supports at most eight external drivers, including a zero-count
  release. Multiple opposing binary drives produce contention and X.
- `step(updates,count)`: validated manual clock updates, settle pre-clock,
  advance one tick, sample every block before committing any register, then
  settle post-clock. Periodic source transitions use the same modulo formula
  as JavaScript. No automatic wall-clock execution.
- `run(ticks)`: bounded batch (0–1024), no manual changes.
- `state()`: read-only runtime reference, valid until next mutation;
  `routing()` and `sinkClock(block)` provide immutable-by-copy signal snapshots.

Signals are 0, 1, X=2, Z=3. Unknown LUT addresses resolve to a binary output
only if all compatible entries agree. Rising/falling edges require strict
binary transitions; reset uses the same synchronous four-state mux semantics.
Local and global settling each have a 64-evaluation bound. Convergence failure
returns `NonConvergence` and retains the failure phase, tick, global count and
local block/count. A failure before a clock leaves time unchanged; post-clock
failure retains the committed state. The validated stimuli API permits recovery
from oscillation. The engine is synchronous and requires serialized access.

Runtime results are status codes, not exceptions. Invalid program/stimulus/
clock/batch inputs are rejected without changing the active engine. Native
scope is intentionally bounded: a fixed device, 8 drivers per pin, fixed delta
limits, and numeric indexed snapshots. Browser traces, rich diagnostic history,
project metadata, JSON parsing and DOM UI remain host responsibilities. No GPIO
or serial implementation is included in this milestone.

## Verification and resource measurements

`npm test` runs the original 170 tests and nine native tests; `npm run test:native`
runs the native suite alone. Node 20+ and a C++11 compiler (`g++` or `CXX`)
are required for tests. Both native binaries are compiled into a temporary
folder with strict warnings, exceptions and RTTI disabled and are removed
on completion. `tools/native-probe.cpp` is a host-only verification adapter;
it is not part of the embedded library. Native tests cover:

- 1,048,576 binary LUT evaluations, 256 four-state patterns on representative
  truth tables, logic primitives, CRC and unloaded API behavior.
- All 35 counter actions and all 136 formal assertions; full compared state
  includes tick, phase, convergence, clock edges, block inputs, LUT results,
  registers and selected outputs, pins, contention, external driver lists,
  segment values, input ports and canonical net roots.
- Periodic and falling-edge clocks, manual X/Z transitions, large periods,
  cross-block simultaneous register sampling, bounded runs, reset, global
  and local feedback failures/recovery, bidirectional I/O, and contention.
- All 88 switches enabled and all 72 ports connected, and independent image
  integrity/structural validation including preservation of active state.

On the x86-64 Linux compiler build, sizeof(Engine) = 608 bytes and
sizeof(Program) = 280 bytes; the wire image is always 272 bytes regardless of
ABI. These are object sizes, not total RAM requirements (stack, program buffer,
firmware and platform overhead also apply). A size-optimized core object was
inspected for undefined symbol dependencies. No actual Arduino/ESP32 toolchain
or physical GPIO/clock timing is verified in M12. The next milestones are M13
(Virtual FPGA Hardware Target and Design Download) and M14 (Physical I/O
Monitoring and Debugging).
