---
name: dynamic-debugging
description: "Dynamic debugging and memory forensics: set breakpoints, step, inspect registers and stack, and automate with scripts using x64dbg / WinDbg / gdb / lldb."
whenToUse: "Load before setting breakpoints, dumping memory, or adding runtime hooks and traces."
---

Dynamic debugging and memory forensics: set breakpoints, step, inspect registers and stack, and automate with scripts using x64dbg / WinDbg / gdb / lldb.

- Set breakpoints at key APIs (crypto, file, network, licensing) to confirm data flow and call timing.
- Dump code and data decrypted/unpacked at runtime (memory is closer to the truth than disk).
- Use frida to hook key functions at runtime and print arguments, return values, and call stacks; run a code fragment standalone with Unicorn/Qiling.
- For packed/anti-debug samples: identify TLS callbacks, timing checks, and breakpoint scans, bypass them, then analyze.

Deliverables: trigger paths, memory snapshots, hook/trace scripts, and real test logs. Run unknown samples only in an isolated VM or sandbox, never on a real host.
