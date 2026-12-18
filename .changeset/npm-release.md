---
'@ugas/runtime': minor
---

[Added] `@ugas/runtime` is published to npm.

- **Built package.** The tarball ships compiled JavaScript and `.d.ts` in `dist/`, so it runs from `node_modules` on Node 24 with no flags. The `ugas-play` CLI is included.
- **Release flow.** Merging the `chore: release` PR publishes the package with provenance through npm trusted publishing. See `RELEASING.md`.
