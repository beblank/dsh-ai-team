---
name: reimplementation
description: "Algorithm reimplementation: produce clean, readable, testable implementations from recovered logic."
whenToUse: "Load before rewriting a recovered algorithm into clean, runnable code."
---

Algorithm reimplementation: produce clean, readable, testable implementations from recovered logic.

- Do not copy decompiler noise (temporary variables, goto spaghetti); rewrite according to the recovered algorithm's intent.
- First generate test vectors (input -> output) from the original program across multiple inputs; the reimplementation must match byte for byte on every vector.
- Align implementation details: integer width and overflow wraparound, byte order, signedness, floating-point rounding, padding, and alignment.
- Cover boundary and exceptional inputs (empty, oversized, invalid) with behavior matching the original; agree on reconciliation criteria with QA.

Deliverables: a runnable reimplementation + a test vector set + evidence that it matches the original entry by entry.
