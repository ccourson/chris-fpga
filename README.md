# CFA-Micro — M04

Chris FPGA Studio's simulation core: four-state signals (M01), configurable
LUT4 logic elements (M02), logic blocks with local interconnect (M03), and
programmable global interconnect with four-state electrical net resolution (M04).

Run `npm test` with Node.js 20 or newer. No dependency installation required.

- [M01 — Four-State Signal Library](docs/specifications/CFA-M01-SPEC-001.md)
- [M02 — Logic Element Simulation](docs/specifications/CFA-M02-SPEC-001.md)
- [M03 — Logic Block Simulation](docs/specifications/CFA-M03-SPEC-001.md)
- [M04 — Global Interconnect](docs/specifications/CFA-M04-SPEC-001.md)
- [CFA-ADR-003 revision 2](docs/architecture/CFA-ADR-003.md)
- [CFA-ADR-004 revision 2](docs/architecture/CFA-ADR-004.md)

The M04 specification contains a complete two-segment example device and
routing configuration. With those objects, resolve a signal using:

```js
import { GlobalInterconnect } from './src/core/global-interconnect.js';

const fabric = new GlobalInterconnect(device, config);
console.log(fabric.resolve({'LB0.out0': 1}).inputs['LB1.in0']); // 1
```

This is a headless simulation core, not yet a complete FPGA simulator.
Next milestone: M05 — Input/Output Blocks.
