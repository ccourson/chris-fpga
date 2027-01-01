# CFA-Micro — M09

Chris FPGA Studio's integrated FPGA simulation core with a formal, versioned
CFA-Micro v1.0.0 hardware definition, configuration validation and portable
JSON programming, bounded diagnostics, signal tracing and isolated verification.

Run `npm test` with Node.js 20 or newer. No dependency installation required.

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
- [CFA-ADR-003 revision 2](docs/architecture/CFA-ADR-003.md)
- [CFA-ADR-004 revision 2](docs/architecture/CFA-ADR-004.md)

This remains a headless simulator with no background timers.
Next milestone: M10 — Browser User Interface.
