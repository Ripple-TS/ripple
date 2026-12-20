---
"@ripple-ts/vite-plugin": patch
---

Declare `vite` and `ripple` as required peer dependencies so strict package
managers resolve them from the consuming app instead of an accidental hoisted
copy.
