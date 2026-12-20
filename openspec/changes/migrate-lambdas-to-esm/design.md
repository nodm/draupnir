## Context

- Five esbuild targets use `@nx/esbuild:esbuild` with `format: ["cjs"]`: `bot`, `ingestion`,
  `mcp`, and `infra` (`build-migrate-database`, `build-pre-sign-up-trigger`). The executor
  emits `.cjs` for CJS and `.js` for ESM (`.mjs` when `esbuildOptions.outExtension` asks for
  it), and copies the source `package.json` (including `"type"`) into the output through
  `generatePackageJson`.
- Pulumi `handler` strings are `name.handler` with no extension, and each Lambda's code is a
  `FileArchive` of the output directory. Lambda resolves the extension (`.js`, `.mjs`, `.cjs`).
- `infra/lib/databaseMigrations.ts` hashes `migrateDatabase.cjs` to decide when to re-run
  the migration invocation.
- The five packages are `"type": "commonjs"`; `bot`, `ingestion`, `mcp` and `shared` use
  `module: commonjs`, `infra` uses `module`/`moduleResolution: node16`. Elsewhere
  `moduleResolution` is `bundler` from `tsconfig.base.json`. `infra` is also the Pulumi
  program, which `pulumi` runs through ts-node as CommonJS, and `infra/src` (a Lambda
  source) imports `shared` under `node16` resolution. Root is already `"type": "module"`. Application
  code has no `require`/`__dirname`; only specs use `__dirname`. `bot/scripts/webhook.mjs`
  is already ESM.
- Runtime is `nodejs26.x` since #114; root `@types/node` is `^22`.

## Goals / Non-Goals

**Goals:**
- Every Lambda bundle is ESM and runs on `nodejs26.x` with the same behavior.
- Source, specs and tooling agree on ESM, so no module-format mismatch in typecheck/tests.

**Non-Goals:**
- Handler renames, `.js` extensions on relative imports, bundling AWS/MCP SDKs, or any
  application logic change.

## Decisions

- **Output `.mjs` (via `esbuildOptions.outExtension: {'.js': '.mjs'}`), and `"type": "module"`
  in `bot`, `ingestion` and `mcp`.** AWS's Node.js handler docs recommend ES modules, use `.mjs`
  in their examples, and document `.js` plus `"type": "module"` as also supported. `.mjs`
  is ESM whatever the surrounding `package.json` says, so a missing or regenerated output
  `package.json` cannot flip a bundle back to CommonJS. Lambda resolves `handler.handler`
  to `handler.mjs`, so no Pulumi `handler` string changes. The source `"type": "module"`
  keeps TypeScript, vitest and eslint consistent with the bundles. Alternative: default
  `.js` output with `"type": "module"` in the generated `package.json`: fewer options, but
  it depends on that file.
- **`shared` and `infra` stay CommonJS.** `infra` is run by Pulumi through ts-node as
  CommonJS; ESM there would force `.js` suffixes on every import in `infra/lib`. `infra/src`
  imports `shared` under `node16` resolution, which rejects an ESM `shared` ("CommonJS
  module cannot import an ES module"). Both are only bundled, so the Lambda output is ESM
  anyway: `.mjs` files are ESM beside a `"type": "commonjs"` `package.json`. Alternative:
  convert both and move Pulumi to an ESM loader; rejected as risk with no runtime benefit.
- **`module: esnext` in `bot`, `ingestion`, `mcp`; keep `moduleResolution: bundler`.** esbuild resolves everything at
  build time, so `node16`/`nodenext` would only add `.js` suffixes to relative imports.
  `esnext` is enough to allow `import.meta.dirname` in specs.
- **Banner for CJS interop.** esbuild's ESM output has no `require`, `__dirname` or
  `__filename`. A `banner.js` through `esbuildOptions` defines `require` with
  `createRequire(import.meta.url)` (and `__filename`/`__dirname` if a bundled dependency
  needs them). Applied to the `thirdParty: true` targets (`bot`, `ingestion`, `mcp`,
  migrate-database); the pre-sign-up trigger bundles no third-party code. Alternative: no
  banner and fix failures as found; rejected because they only surface at runtime in
  Lambda.
- **Externals unchanged.** `@aws-sdk/*` comes from the runtime and `@modelcontextprotocol/*`
  is installed by `mcp:install-deps`; both ship ESM-compatible `exports`, so `import` of
  them from an ESM bundle works. The `install-deps` script's `node -e` uses `require`
  inside `node -e`, which is CJS eval and unaffected.
- **Specs use `import.meta.dirname`** (Node 20.11+; the repo runs Node 26 locally and in CI).
  Vitest runs the specs as ESM, so `__dirname` would be undefined.
- **`@types/node` to `^26`**, here because ESM-only APIs such as `import.meta.dirname`
  type-check against the new types. Typecheck every project.
- **Migration hash** reads `migrateDatabase.mjs`. The hash changes anyway because the bundle
  changes, so the invocation is replaced, which re-runs it once.

## Risks / Trade-offs

- A bundled dependency needs `require`/`__dirname` in a way the banner doesn't cover →
  smoke-run every bundle with `node` (import and call path with dummy env) before deploy.
- Flipping `"type": "module"` breaks a tool that loads a `.js`/`.ts` config as CJS (eslint,
  vitest, nx) → run `lint typecheck test build` across the repo; configs are already
  `.mjs`/`.mts` where checked (`mcp/eslint.config.mjs`, `vitest.config.mts`); fix or
  rename any that fail.
- pglite under ESM in vitest → covered by the full `test` run (serial, per `nx.json`).
- Cold start difference is small and not measured; ESM import adds no extra step in a
  single bundled file.
- `infra:preview` must show only Lambda `~code` updates: `pre-sign-up-trigger`,
  `bot-webhook`, `bot-worker`, `bot-callback`, `bot-retention`, `migrate-database`,
  `ingest`, `rebuild-account`, `mcp`, `mcp-oauth`. The `migrate-database` Invocation shows
  as a replace (`+-`): its `triggers` hash changes with the bundle. It is an invoke
  resource, not a data store, and the runner is idempotent. Nothing else is replaced or
  deleted, and no `handler` diff appears. A `runtime` diff means #114 isn't deployed yet.

## Migration Plan

1. Merge with #114 deployed first (runtime 26).
2. Owner reads `infra:preview`, runs the deploy.
3. Smoke test: send a bot message, upload a statement, call an MCP tool, sign in.
4. Rollback: revert the PR and redeploy; no data or schema change.
