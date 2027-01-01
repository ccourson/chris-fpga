# CFA-Micro — M06

Chris FPGA Studio's simulation core: four-state signals (M01), configurable
LUT4 logic elements (M02), local logic blocks (M03), programmable global
interconnect (M04), virtual I/O blocks (M05), and dedicated clock distribution
with manual and periodic sources (M06).

Run `npm test` with Node.js 20 or newer. No dependency installation required.

- [M01 — Four-State Signal Library](docs/specifications/CFA-M01-SPEC-001.md)
- [M02 — Logic Element Simulation](docs/specifications/CFA-M02-SPEC-001.md)
- [M03 — Logic Block Simulation](docs/specifications/CFA-M03-SPEC-001.md)
- [M04 — Global Interconnect](docs/specifications/CFA-M04-SPEC-001.md)
- [M05 — Input/Output Blocks](docs/specifications/CFA-M05-SPEC-001.md)
- [M06 — Clock Distribution](docs/specifications/CFA-M06-SPEC-001.md)
- [CFA-ADR-003 revision 2](docs/architecture/CFA-ADR-003.md)
- [CFA-ADR-004 revision 2](docs/architecture/CFA-ADR-004.md)

Example (ES modules):

```js
import { ClockNetwork } from './src/core/clock-distribution.js';

const clocks = new ClockNetwork(
    {sources: ['CLK0'], sinks: ['LB0']},
    {
        sources: [{id: 'CLK0', mode: 'periodic', lowTicks: 1, highTicks: 1}],
        connections: [{sink: 'LB0', source: 'CLK0'}]
    }
);
console.log(clocks.step().sinks.LB0.rising);  // true
console.log(clocks.step().sinks.LB0.falling); // true
```

This is a headless simulation core with no background timers.
Next milestone: M07 — Integrated Simulation Engine.
