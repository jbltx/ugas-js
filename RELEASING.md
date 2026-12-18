# Releasing

`@ugas/runtime` is published to npm. `@ugas/viewer` is private: it shares the version but is never published. The two packages are a `fixed` group in [`.changeset/config.json`](.changeset/config.json), so the repo has one version.

## The flow

1. Every change that affects a package adds a changeset (`pnpm changeset`, see the [README](README.md#changes)).
2. Each push to `main` runs [`release.yml`](.github/workflows/release.yml). While changesets are pending, [`changesets/action`](https://github.com/changesets/action) opens or updates the `chore: release` PR with the version bumps and changelogs.
3. Merge that PR. The same workflow then runs `pnpm run release`: it builds `@ugas/runtime` and runs `changeset publish`, which publishes the new version with provenance, then pushes the git tag and creates the GitHub release.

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
3. npm only lets you configure trusted publishing on a package that exists, so publish an empty placeholder by hand, signed in with 2FA. In an empty directory outside the repo, write a `package.json` with only `"name": "@ugas/runtime"`, `"version": "0.0.0"`, a description saying it is a placeholder, and the license, then:
   ```sh
   npm login --registry https://registry.npmjs.org
   npm publish --access public --registry https://registry.npmjs.org
   ```
   Name the registry explicitly if your npm points at another one by default. The `@ugas` scope must already be yours (it is, from `@ugas/spec`). The first real version comes from the workflow, with provenance. Version 0.0.0 can be deprecated after that.
4. On npmjs.com, open `@ugas/runtime`, **Settings → Trusted publishing → GitHub Actions**:
   - Organization or user: `jbltx`
   - Repository: `ugas-js`
   - Workflow filename: `release.yml`
   - Environment: leave empty
5. In the same settings, set **Publishing access** to **Require two-factor authentication and disallow tokens**. Trusted publishing still works with it.
