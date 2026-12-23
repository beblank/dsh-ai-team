---
name: security-audit
description: "Security audit:"
whenToUse: "Load before a security audit or checking permission and dependency risks."
---

Security audit:

- Check each threat surface in turn: external input, permission boundaries, secrets and credentials, dependencies and supply chain.
- Report only issues that can be reproduced or tied to a specific code location.
- Give a risk level and a minimal fix.
- Do not perform destructive verification; stop once the issue is demonstrable.

Deliverables: an issue list (location, risk, reproduction, fix).
