# CFA-ADR-004 — Logic Block Local Interconnect

Revision: 2 (architectural reconciliation)
Status: Approved.

The original revision's detailed text could not be recovered. This revision
establishes the approved M03 baseline.

An initial CFA-Micro logic block contains four M02 logic elements, eight
external data inputs and four outputs (one per element). The number of
elements and data inputs is configurable. Each element's four LUT inputs
and synchronous reset input have independent programmable source selectors.
A source may be any block data input, any selected LE output in the same
block (including feedback), constant 0 or 1, or disconnected (Z).
The block receives a shared dedicated clock; each LE retains its configured
edge selection. There is no general-purpose routing of clock signals in M03.

Local wiring is evaluated using deterministic delta-cycle snapshots with a
bounded settling limit. All elements sample before any register commits.
Combinational logic is settled again after the commit. Four-state semantics
follow M01 and M02.

Global interconnect, I/O blocks and clock distribution are deferred to their
respective milestones. This is a logical source-selector model, not a
physical FPGA routing or delay model.
