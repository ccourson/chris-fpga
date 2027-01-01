# CFA-M01-SPEC-001 — Four-State Signal Library

Status: Approved. Target release: v0.1.0.

Signals are immutable numeric constants LOW=0, HIGH=1, X=2, Z=3.

## Driver resolution

| Driver | 0 | 1 | X | Z |
|---|---|---|---|---|
| 0 | 0 | X | X | 0 |
| 1 | X | 1 | X | 1 |
| X | X | X | X | X |
| Z | 0 | 1 | X | Z |

An empty driver collection resolves to Z. Resolution is order independent.

## Operations

Exports: not, and, or, xor, nand, nor, xnor, mux(s,a,b), triState(data,enable), risingEdge, fallingEdge, isValid, fromString, toString, resolve.
Ordinary logic normalizes Z to X, retaining controlling values. Mux selects a for 0 and b for 1; unknown selectors return the common normalized input or X. Three-state buffer: disabled returns Z; enabled passes data; unknown enable returns X except when data is Z, which remains Z. This last detail is an implementation choice. Edges are strictly 0→1 and 1→0. Invalid signal values throw, except isValid returns false. String conversion accepts uppercase X and Z and exact strings 0 and 1.

## Verification

Exhaustive gate, two-driver, mux, tri-state and edge tables; all three-driver permutations; invalid input tests. No dependencies or DOM references. Run npm test.

Original detailed CFA-ADR-002 has not been recovered; compatibility remains unverified.
