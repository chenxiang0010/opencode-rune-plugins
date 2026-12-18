---
name: verification-planning
description: Define concrete, reproducible checks before implementing a change.
---

# Verification Planning

Before editing, write down how the result will be verified.

1. Identify the smallest commands that prove the change works (typecheck, lint, unit test, build, smoke run).
2. For each acceptance criterion, name the exact check and expected result.
3. Include one negative or regression check when the change touches shared behavior.
4. Prefer existing project scripts over ad-hoc commands.
5. If a check is impossible in the current environment, state that and name the manual step.

Run the checks after the change and report actual output. A plan without a verification step is incomplete.
