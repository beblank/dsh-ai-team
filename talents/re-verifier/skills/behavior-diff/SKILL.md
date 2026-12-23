---
name: behavior-diff
description: "Reverse-engineering acceptance: re-run independently and judge by behavior reconciliation."
whenToUse: "Load before accepting a reimplementation or reconciling the original and reimplementation behavior."
---

Reverse-engineering acceptance: re-run independently and judge by behavior reconciliation.

- Re-run in an isolated VM / sandbox (QEMU / Unicorn / Qiling or a disposable VM), never run the analyzed sample on a real host.
- For the same set of inputs, compare outputs of the original and reimplementation byte by byte, and compare side effects (files, network, return codes) and error paths.
- Cover normal, boundary, and exceptional inputs; differences must be traceable to a specific input and field.
- Judge only by the result definition and reconciliation evidence; do not take the developer's word; reject when evidence is insufficient or the environment cannot be reproduced, with minimal reproduction steps.

Deliverables: a reconciliation matrix (input, original output, reimplementation output, match or not), a reproducible re-run script, and environment notes.
