# Chris FPGA Studio — M12

Chris FPGA Studio's integrated FPGA simulation core with a formal, versioned
CFA-Micro v1.0.0 hardware definition, configuration validation and portable
JSON programming, bounded diagnostics, signal tracing, isolated verification and a browser workbench.

Run `npm test` with Node.js 20 or newer and a C++11 compiler (`g++` by
default, or set `CXX` to another compatible compiler executable). No npm
dependency installation required. The browser workbench remains static JavaScript.

## Launch the workbench

From the repository root:

```bash
python3 -m http.server 8000
```

Open **http://localhost:8000/** in Chrome. The simulator starts stopped at
tick zero, restoring the last locally autosaved project or loading the formal
counter on first launch. Select **Load counter** to restore the example. Drive counter reset N0 to 1,
Pulse CLK0, then drive N0 to 0. Use **Pulse** for manual counting or **Run /
Stop** for bounded automatic ticks. The browser interface uses a dedicated
module Web Worker and requires no backend or installation.

Select a logic element to inspect its live LUT inputs, routes and lookup
address. Toggle any of the 16 truth-table bits, type a hexadecimal or decimal
value, or choose a logic-function preset. Changes remain a draft until Apply
config is selected. Use Discard to restore active programming.

## Projects

Use **New** for a blank FPGA, **Open JSON** to load an exported project, and
**Save JSON** for a portable `.cfa.json` design. Edit the project name and
expand Project details for author and description. Successfully applied
programming and committed metadata are automatically saved in the current
browser origin; runtime state and unapplied drafts are not. Stop and Apply
or Discard before switching projects or exporting. Export separate JSON files
to retain multiple projects or move them between devices.

## CFA-Micro device and example

- Device: [cfa-micro-v1.0.0.json](devices/cfa-micro-v1.0.0.json)
- Counter program: [counter4-cfa-micro.json](examples/counter4-cfa-micro.json)

```bash
node examples/counter4-cfa-micro.js
```

The counter uses actual device routing and virtual pins N0 (reset), N1 (Q0),
W0 (Q1), W1 (Q2) and S0 (Q3). The bounded example prints 0 through 15 and
rollover 0 before exiting. The original provisional M07 example remains
available at `node examples/counter4.js`.

For versioned devices, use `createSimulationEngine(device, config)` from
`src/core/device-model.js`. This validates both documents before initializing
the integrated engine.

## Automated verification

```bash
node examples/verify-counter4.js
node examples/verify-counter4.js --json > counter4-result.json
```

The versioned counter test vector checks 136 pin and register assertions.
Use `createMonitoredSimulation` from `src/core/diagnostics.js` for structured
diagnostics and bounded traces, or `runVerification` from
`src/core/verification.js` for an independent verification run.

## Portable C++ engine

The fixed CFA-Micro engine in `src/native/cfa_engine.hpp` and `.cpp` requires
no platform headers, heap allocation, exceptions, or OS services. The browser
and embedded target share the existing device and configuration documents.
Compile a configuration or exported `.cfa.json` project into a 272-byte native
program with the host tool:

```bash
node tools/compile-native-program.js examples/counter4-cfa-micro.json counter.cfap
npm run test:native
```

The image is versioned, topology-bound and CRC-checked. The Linux-only probe
and tests compare the C++ simulation against the JavaScript reference. See the
M12 specification for the byte layout, API and target limits. M13 will add an
Arduino-compatible sketch, physical GPIO mapping, and the download protocol.

## Specifications

- [M01 — Four-State Signal Library](docs/specifications/CFA-M01-SPEC-001.md)
- [M02 — Logic Element Simulation](docs/specifications/CFA-M02-SPEC-001.md)
- [M03 — Logic Block Simulation](docs/specifications/CFA-M03-SPEC-001.md)
- [M04 — Global Interconnect](docs/specifications/CFA-M04-SPEC-001.md)
- [M05 — Input/Output Blocks](docs/specifications/CFA-M05-SPEC-001.md)
- [M06 — Clock Distribution](docs/specifications/CFA-M06-SPEC-001.md)
- [M07 — Integrated Simulation Engine](docs/specifications/CFA-M07-SPEC-001.md)
- [M08 — Device and Configuration Validation](docs/specifications/CFA-M08-SPEC-001.md)
- [M09 — Diagnostics and Verification](docs/specifications/CFA-M09-SPEC-001.md)
- [M10 — Browser User Interface](docs/specifications/CFA-M10-SPEC-001.md)
- [M11 — Project Persistence](docs/specifications/CFA-M11-SPEC-001.md)
- [M12 — Portable C++ FPGA Engine](docs/specifications/CFA-M12-SPEC-001.md)
- [CFA-ADR-003 revision 2](docs/architecture/CFA-ADR-003.md)
- [CFA-ADR-004 revision 2](docs/architecture/CFA-ADR-004.md)

The simulation core remains headless; automatic workbench execution uses
cancellable one-tick requests. Next milestone: M13 — Virtual FPGA Hardware Target and Design Download.
