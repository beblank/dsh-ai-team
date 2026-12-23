---
name: mobile-re
description: "Mobile reverse engineering: locate features, bypass protections, and recover data flow."
whenToUse: "Load before reverse-engineering an Android APK / iOS app, unpacking, or runtime hooking."
---

Mobile reverse engineering: locate features, bypass protections, and recover data flow.

- Android: decompile dex with jadx / apktool and patch smali; hook Java and native code at runtime with frida / Objection.
  Handle hardening (unpacking: dump dex / rebuild memory), the native .so layer (analyze JNI with IDA), SSL pinning, and integrity checks.
- iOS: list classes and methods with frida + class-dump, analyze Mach-O with Hopper / IDA, and handle app decryption (dump the decrypted executable segment).
- Start from entry Activities/ViewControllers, permissions, and network requests to locate features, then hook key methods to print arguments and return values.

Deliverables: a list of key classes/methods, hook scripts, and a data-flow description. Analyze only authorized apps and respect their license terms.
