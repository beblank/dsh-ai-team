---
name: deobfuscation
description: "Deobfuscation and algorithm recovery: restore obfuscated code to readable logic, then recover the algorithms inside it."
whenToUse: "Load when facing OLLVM/VMProtect obfuscation or needing to recover an algorithm."
---

Deobfuscation and algorithm recovery: restore obfuscated code to readable logic, then recover the algorithms inside it.

- Identify the OLLVM triad: control-flow flattening (dispatcher + state variable), bogus control flow (opaque predicates), and instruction substitution (arithmetic identity expansion).
- Locate real branches with symbolic execution (angr) or taint analysis, and script patches to remove the dispatcher and restore the original CFG.
- For VM protection: recover the handler table and bytecode semantics, and write a decompiler that translates bytecode back to pseudocode.
- Recover encryption/encoding algorithms step by step into pseudocode, and check constants (S-boxes, magic numbers, round counts, polynomials) to pin down the algorithm or a variant.

Deliverables: the deobfuscated CFG, recovered algorithm pseudocode, and a reproducible patch script or angr script.
