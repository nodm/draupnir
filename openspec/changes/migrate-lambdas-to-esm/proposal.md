## Why

Every Lambda is bundled as CommonJS (`format: ["cjs"]`, `.cjs` output, `"type": "commonjs"`
packages, `module: commonjs`) although the runtime is now `nodejs26.x` (#114) and ESM is
the recommended module system for Node. ESM is where the Node platform and the MCP and AWS
SDKs are going, and `@types/node` (`^22`) lags the runtime.

## What Changes

- Bundle the five Lambda targets (`bot`, `ingestion`, `mcp`, `infra` migrate-database and
  pre-sign-up trigger) as ESM instead of CJS.
- Mark `bot`, `ingestion` and `mcp` `"type": "module"` and compile them with `module: esnext`
  (module resolution stays `bundler`), so the bundles, specs and tooling agree. `shared` and
  `infra` stay CommonJS (see design).
- Add a banner to the bundles so bundled CommonJS dependencies that call `require` or read
  `__dirname` keep working.
- Specs in `bot`, `ingestion` and `mcp` use `import.meta.dirname` instead of `__dirname`.
- Bump the root `@types/node` from `^22` to `^26`.
- Emit `.mjs` entry points and hash `migrateDatabase.mjs` instead of `migrateDatabase.cjs`
  for the migration trigger.

Deliberately not done:

- Renaming handlers or changing Pulumi `handler` strings: Lambda resolves `handler.handler`
  to `handler.mjs` by itself.
- Emitting `.js` with `"type": "module"` in the output `package.json`: valid, but `.mjs` is
  what AWS's Node.js handler docs use and does not depend on a generated `package.json`.
- Switching `moduleResolution` to `node16`/`nodenext`: it would force `.js` extensions on
  every relative import for no runtime gain, since esbuild bundles everything.
- Bundling `@aws-sdk/*` or `@modelcontextprotocol/*`: they stay external as today.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `monorepo-workspace`: Lambda bundles are emitted as ES modules, and every Lambda target
  (not only `bot`, `ingestion`, `mcp`) is covered.

## Impact

Code: `*/project.json` esbuild targets, `*/package.json`, `*/tsconfig*.json`, root
`package.json` and lockfile (`@types/node`), `infra/lib/databaseMigrations.ts`, spec files
that use `__dirname`. No application logic changes.

Prod: no data, schema or resource changes. `infra:preview` shows only Lambda `~code`
updates; the `migrate-database` Invocation is replaced (re-runs once) because its bundle hash
changes; it is an invoke resource, not a data store, and idempotent (no-op when nothing is
pending). Needs #114 deployed first (runtime
`nodejs26.x`). Rollback: revert and redeploy.
