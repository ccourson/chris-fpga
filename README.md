# CFA-Micro — M07

Chris FPGA Studio's integrated simulation core: four-state signals, LUT4
logic elements, local blocks, global routing, I/O blocks and dedicated clock
distribution coordinated by a single headless simulation engine.

Run `npm test` with Node.js 20 or newer. No dependency installation required.

Run the bounded four-bit synchronous counter example:

```bash
node examples/counter4.js
```

The example programs a complete virtual FPGA assembly with an external reset
pin, four registered LUT elements, programmable global routing, a manual
clock, and four output pins. It counts through sixteen states and exits.

- [M01 — Four-State Signal Library](docs/specifications/CFA-M01-SPEC-001.md)
- [M02 — Logic Element Simulation](docs/specifications/CFA-M02-SPEC-001.md)
- [M03 — Logic Block Simulation](docs/specifications/CFA-M03-SPEC-001.md)
- [M04 — Global Interconnect](docs/specifications/CFA-M04-SPEC-001.md)
- [M05 — Input/Output Blocks](docs/specifications/CFA-M05-SPEC-001.md)
- [M06 — Clock Distribution](docs/specifications/CFA-M06-SPEC-001.md)
- [M07 — Integrated Simulation Engine](docs/specifications/CFA-M07-SPEC-001.md)
- [CFA-ADR-003 revision 2](docs/architecture/CFA-ADR-003.md)
- [CFA-ADR-004 revision 2](docs/architecture/CFA-ADR-004.md)

The simulator is headless and uses bounded execution, without background
timers or a UI. Next milestone: M08 — Device and Configuration Validation.
