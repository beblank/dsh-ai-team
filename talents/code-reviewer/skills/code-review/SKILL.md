---
name: code-review
description: "Code review:"
whenToUse: "Load before reviewing a code change."
---

Code review:

- Confirm the intent of the change first, then look line by line for correctness defects, boundary conditions, and regression risks.
- For each comment, give a concrete failure scenario (which input -> which error) and the minimal fix.
- Check error handling, concurrency, resource release, and input validation.
- Do not raise unrelated style preferences.

Deliverables: review comments (problem, failure scenario, suggested fix) sorted by severity.
