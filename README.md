# CFA-Micro — M05

Chris FPGA Studio's simulation core: four-state signals (M01), configurable
LUT4 logic elements (M02), logic blocks with local interconnect (M03),
programmable global interconnect (M04), and input/output blocks (M05).

Run `npm test` with Node.js 20 or newer. No dependency installation required.

- [M01 — Four-State Signal Library](docs/specifications/CFA-M01-SPEC-001.md)
- [M02 — Logic Element Simulation](docs/specifications/CFA-M02-SPEC-001.md)
- [M03 — Logic Block Simulation](docs/specifications/CFA-M03-SPEC-001.md)
- [M04 — Global Interconnect](docs/specifications/CFA-M04-SPEC-001.md)
- [M05 — Input/Output Blocks](docs/specifications/CFA-M05-SPEC-001.md)
- [CFA-ADR-003 revision 2](docs/architecture/CFA-ADR-003.md)
- [CFA-ADR-004 revision 2](docs/architecture/CFA-ADR-004.md)

Example (ES modules), bidirectional pin receiving and transmitting:

```js
import { IOBlock } from './src/core/io-block.js';

const pin = new IOBlock({mode: 'bidirectional', enableMode: 'signal'});
console.log(pin.evaluate({outputEnable: 0, externalDrivers: [1]}).fabricInput); // 1
console.log(pin.evaluate({fabricData: 0, outputEnable: 1}).pin); // 0
console.log(pin.evaluate({fabricData: 0, outputEnable: 1, externalDrivers: [1]}).contention); // true
```

Headless simulation core; full device and global clock coordination are
not implemented yet. Next milestone: M06 — Clock Distribution.
