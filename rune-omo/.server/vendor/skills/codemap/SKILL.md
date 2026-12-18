---
name: codemap
description: Build a compact hierarchical map of a codebase before exploring or planning changes.
---

# Codemap

Build a small, accurate map of the relevant code before deep exploration.

1. Find the project root and read its manifest files.
2. List top-level directories and the main entry points.
3. For each area relevant to the task, record: path, responsibility, key files, and how it connects to others.
4. Note test locations and the commands that run them.
5. Keep the map concise (10-30 lines) and update it when the architecture changes.

Use this map to decide which files to read or which subagent to delegate to. Do not guess module boundaries from names alone.
