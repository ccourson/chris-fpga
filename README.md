# CFA-Micro — M03

Chris FPGA Studio's simulation core: four-state signals (M01), configurable
LUT4 logic elements with synchronous D flip-flops (M02), and logic blocks with
programmable local interconnect (M03).

Run `npm test` with Node.js 20 or newer. No dependency installation required.

- [M01 — Four-State Signal Library](docs/specifications/CFA-M01-SPEC-001.md)
- [M02 — Logic Element Simulation](docs/specifications/CFA-M02-SPEC-001.md)
- [M03 — Logic Block Simulation](docs/specifications/CFA-M03-SPEC-001.md)
- [CFA-ADR-003 revision 2](docs/architecture/CFA-ADR-003.md)
- [CFA-ADR-004 revision 2](docs/architecture/CFA-ADR-004.md)

Example (ES modules), a block with a registered pass-through:

```js
import { LogicBlock } from './src/core/logic-block.js';

const block = new LogicBlock({
    inputCount: 1,
    elements: [{
        logic: {
            lut: '0xAAAA', outputMode: 'registered',
            clockEdge: 'rising', resetValue: 0
        },
        inputs: ['input:0', '0', '0', '0'],
        reset: '0'
    }]
});
block.step([1], 0);
block.step([1], 1);
console.log(block.getOutputs()); // [1]
```

This is a headless simulation core, not yet a complete FPGA simulator.
Next milestone: M04 — Global Interconnect.
