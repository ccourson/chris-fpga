# CFA-M02-SPEC-001 — Logic Element Simulation

Status: Approved. Target release: v0.2.0.
Depends on CFA-M01-SPEC-001 and CFA-ADR-003 revision 2.

## LUT4

Four input values, I0 through I3, use the M01 numeric signal encoding. I0 is
the least significant address bit. For binary inputs:
address = I0 | (I1 << 1) | (I2 << 2) | (I3 << 3).
Output is the bit at that address in the 16-bit truth table.

For X or Z inputs, consider every compatible binary address. Return a known
value only when all candidate bits agree; otherwise return X.

| LUT | Function |
|---|---|
| 0x0000 | Constant 0 |
| 0xFFFF | Constant 1 |
| 0xAAAA | I0 |
| 0x5555 | NOT I0 |
| 0x8888 | I0 AND I1 |
| 0xEEEE | I0 OR I1 |
| 0x6666 | I0 XOR I1 |

## Register and output

The register initializes to X. On a configured strict M01 clock edge, it
captures the LUT output, unless synchronous active-high reset is asserted.
Reset takes precedence and sets the configured binary reset value. If reset
is X or Z on an active edge, return the common value of data and resetValue
when equal, otherwise X. Non-active edges preserve the register.

Combinational mode exposes the LUT output; registered mode exposes the
committed register. The register operates in either mode. Sampling and
commitment are separate so all registers can sample prior to any update.

## Public API and implementation conventions

- validateConfig(config): validates required fields and returns a frozen,
  normalized copy. LUT values can be integers 0–65535 or 0x-prefixed
  hexadecimal strings with 1–4 digits. Other fields are required;
  outputMode is combinational or registered; clockEdge is rising or falling;
  resetValue is numeric 0 or 1. Extra fields are ignored.
- evaluateLUT(lut, inputs): returns the current LUT result; inputs must be
  an array of exactly four valid M01 signal values.
- new LogicElement(config): creates an independently configured element.
- evaluate(inputs): updates the combinational result immediately and returns
  the selected output, without changing register or clock history.
- sample(inputs, clock, reset): evaluates current LUT inputs and stages
  the next register and clock values without changing committed state.
  A second sample before commit is rejected.
- commit(): commits a staged sample; no-op if none is pending.
- getOutput(): selected current output.
- getState(): independent snapshot { lutOutput, register, clock, output,
  pending }, with clock representing the last committed sample.
- reset(): simulator initialization, not the hardware reset input. Register
  and previous clock become X, pending sample is cleared, and LUT is
  evaluated with four X inputs (constant LUTs can therefore be known).
  An initial X-to-binary transition is not an edge.

Invalid configurations or signal values throw errors before state is changed.
Future integrated engines must settle combinational logic, sample all
registers, commit all registers, then settle combinational logic again.

The public API conventions above clarify details not fixed in the approved
specification. No physical timing or global routing is modeled here.

## Verification

Run npm test from the project root with Node.js 20 or newer. No external
dependencies or DOM references. M02 tests cover all 65,536 truth tables at
all 16 binary addresses (1,048,576 evaluations), all 256 four-state input
patterns for 12 representative LUTs, both clock edges across all 16 signal
transitions, output modes, synchronous reset, unknown reset, atomic register
updates, and invalid input handling. All original M01 tests are retained.
