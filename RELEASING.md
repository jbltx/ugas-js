# Releasing

`@ugas/runtime` is published to npm. `@ugas/viewer` is private: it shares the version but is never published. The two packages are a `fixed` group in [`.changeset/config.json`](.changeset/config.json), so the repo has one version.

## The flow

1. Every change that affects a package adds a changeset (`pnpm changeset`, see [docs/architecture.md](docs/architecture.md#changes)).
2. Each push to `main` runs [`release.yml`](.github/workflows/release.yml). While changesets are pending, [`changesets/action`](https://github.com/changesets/action) opens or updates the `chore: release` PR with the version bumps and changelogs.
3. Merge that PR. The same workflow then runs `pnpm run release`: it runs `pnpm build:package`, which builds `@ugas/runtime` and the standalone replay page into `packages/runtime/dist/replay/ugas-replay.html`, then `changeset publish`, which sends the new version to npm with provenance, then pushes the git tag and creates the GitHub release. A `prepublishOnly` guard stops the publish if that file is missing. The workflow then attaches the same `ugas-replay.html` to the `@ugas/runtime@<version>` release (see [docs/replay.md](docs/replay.md#standalone-page)).
4. npm holds that version as a staged publish: it is not installable yet. Once npm's own checks pass, the package owner approves it with 2FA on the [staged packages page](https://www.npmjs.com/settings/jbltx/staged-packages), and the version goes live.

The git tag and the GitHub release exist as soon as step 3 ends, so they can be ahead of npm for a while. The version can also be listed on the registry before its tarball can be downloaded.

npm auth is [trusted publishing](https://docs.npmjs.com/trusted-publishers/) (OIDC). No npm token is used.

The workflow uses the default `GITHUB_TOKEN`. Events made with that token do not start other workflows, so CI does not run by itself on the `chore: release` PR. Close and reopen the PR, or push a commit to its branch, to run it.

A prerelease needs `changeset pre enter <tag>` first; see the [Changesets docs](https://github.com/changesets/changesets/blob/main/docs/prereleases.md).

## Checking the package locally

```sh
pnpm install
pnpm --filter @ugas/runtime build     # compiles src/ to packages/runtime/dist/
pnpm --filter @ugas/runtime smoke     # runs the built output: grades G01, validates games/duel
pnpm --filter @ugas/runtime pack:dry  # lists the tarball
```

The workspace `package.json` points `exports` and `bin` at the TypeScript source, for the viewer and the tests. `publishConfig` replaces them with `dist/` when pnpm packs or publishes, and pnpm replaces `catalog:` with the real versions. Check with `pnpm pack` and read the `package.json` in the tarball.

## One-time setup (owner)

1. Create the GitHub repo `jbltx/ugas-js` and push `main`.
2. In the repo settings, **Actions → General → Workflow permissions**, check **Allow GitHub Actions to create and approve pull requests**.
3. On npmjs.com, add a trusted publisher for `@ugas/runtime` (GitHub Actions). npm accepts it before the package exists, so no manual first publish is needed. The `@ugas` scope must already be yours (it is, from `@ugas/spec`).
   - Organization or user: `jbltx`
   - Repository: `ugas-js`
   - Workflow filename: `release.yml`
   - Environment: leave empty
   - Allowed actions: `npm publish`. Leave `npm dist-tag` unchecked. "Staged publishing only" does not fit this flow: the workflow publishes directly.

   npm asks for a first publish within about two days to validate the configuration. Merge the `chore: release` PR inside that window, or create the trusted publisher again later.
4. Once the package exists, open its settings and set **Publishing access** to **Require two-factor authentication and disallow tokens**. Trusted publishing still works with it.
