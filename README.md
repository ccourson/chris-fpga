# CFA-Micro — M02

Chris FPGA Studio's simulation core, with four-state signals (M01) and
configurable LUT4 logic elements with synchronous D flip-flops (M02).

Run `npm test` with Node.js 20 or newer. No dependency installation required.

- [M01 — Four-State Signal Library](docs/specifications/CFA-M01-SPEC-001.md)
- [M02 — Logic Element Simulation](docs/specifications/CFA-M02-SPEC-001.md)
- [CFA-ADR-003 revision 2](docs/architecture/CFA-ADR-003.md)

Example (ES modules):

```js
import { LogicElement } from './src/core/logic-element.js';

const le = new LogicElement({
    lut: '0xAAAA', outputMode: 'registered',
    clockEdge: 'rising', resetValue: 0
});
le.sample([1, 0, 0, 0], 0, 0);
le.commit();
le.sample([1, 0, 0, 0], 1, 0);
le.commit();
console.log(le.getOutput()); // 1
```

This milestone is a headless simulation component, not yet a complete FPGA
simulator. Next milestone: M03 — Logic Block and Local Interconnect.
