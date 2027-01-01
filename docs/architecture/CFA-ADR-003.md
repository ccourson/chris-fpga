# CFA-ADR-003 — Logic Element Configuration

Revision: 2 (architectural reconciliation)
Status: Approved.

The original revision's detailed text could not be recovered. This approved
revision is the authoritative baseline for M02.

Each CFA-Micro logic element comprises a four-input, one-output LUT with a
16-bit truth table, one D-type flip-flop, and a configurable output multiplexer
selecting the combinational LUT output or registered output.

- Selectable rising or falling clock edge.
- Active-high synchronous reset, configurable reset value of 0 or 1.
- Four-state signals as implemented by M01.
- Configuration and runtime state are separate.
- The register runs independently of the output selection.

Example configuration:

```json
{
  "lut": "0xAAAA",
  "outputMode": "combinational",
  "clockEdge": "rising",
  "resetValue": 0
}
```

Larger LUTs, carry chains, clock enables and additional registers are deferred.
