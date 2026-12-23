---
name: static-analysis
description: "Disassembly and decompilation: use IDA Pro / Ghidra / radare2 (rizin) / Binary Ninja to split the target binary into functions and data."
whenToUse: "Load before disassembling, decompiling, or locating algorithms and data structures."
---

Disassembly and decompilation: use IDA Pro / Ghidra / radare2 (rizin) / Binary Ninja to split the target binary into functions and data.

- First locate entry points, strings, import tables, and key APIs (crypto / file / network / license checks) to pin down feature points.
- Recover control flow with a decompiler (Hex-Rays / Ghidra decompiler), label structs, enums, and globals, and give functions meaningful names.
- Identify standard libraries with FLIRT / library signatures; do not mistake libc/STL for the target algorithm.
- Follow data flow through cross-references (xrefs) to trace the core logic.

Deliverables: a function list (address, purpose), key data structures, and the location of suspicious algorithms, each backed by a disassembly or decompilation snippet. Analyze only authorized targets.
