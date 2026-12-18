---
name: simplify
description: Reduce complexity in changed code while preserving behavior.
---

# Simplify

Review the changed code for unnecessary complexity without changing behavior.

1. Remove dead code, unused imports, and duplicated branches introduced by the change.
2. Collapse needless wrappers and one-off abstractions; keep names that explain intent.
3. Prefer existing project helpers over new ones.
4. Keep comments that explain why; delete comments that only restate the code.
5. Re-run the project's verification commands after simplifying.

Do not refactor unrelated code. Keep the diff focused on the task.
