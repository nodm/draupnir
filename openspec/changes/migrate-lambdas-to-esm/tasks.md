## 1. Types and module settings

- [x] 1.1 Bump root `@types/node` to `^26` and verify `pnpm i` succeeds and `pnpm exec nx run-many -t typecheck` passes for every project
- [x] 1.2 Set `"type": "module"` in `bot`, `ingestion` and `mcp` `package.json` and `module: esnext` in their `tsconfig.json` (`shared` and `infra` stay CommonJS); verify `pnpm exec nx run-many -t lint typecheck` passes
- [x] 1.3 Replace `__dirname` with `import.meta.dirname` in the `bot`, `ingestion` and `mcp` specs that use it (`grep -rl __dirname bot ingestion mcp` returns nothing; `shared` and `infra` specs keep it) and verify `pnpm exec nx run-many -t test` passes, including the pglite-backed projects

## 2. ESM bundles

- [x] 2.1 In `bot`, `ingestion`, `mcp` and both `infra` esbuild targets set `format: ["esm"]` and `esbuildOptions.outExtension` `.js` → `.mjs`; add the `createRequire` banner (and `__filename`/`__dirname`) through `esbuildOptions` on the `thirdParty` targets; verify `pnpm exec nx run-many -t build` succeeds
- [x] 2.2 Point the migration checksum in `infra/lib/databaseMigrations.ts` at `migrateDatabase.mjs`; verify `pnpm exec nx test infra` and `nx typecheck infra` pass
- [x] 2.3 Smoke-run every bundle: for each `dist/<app>/*.mjs` entry point, `node --input-type=module -e "import('./<file>').then(m => console.log(typeof m.handler))"` prints `function` with no `require`/`Dynamic require` error; assert no `.cjs` in `dist/` and that Pulumi `handler` strings are unchanged
- [x] 2.4 Verify `mcp:install-deps` still produces a working `dist/mcp` (`pnpm exec nx run mcp:install-deps`, then import `handler.mjs` and `oauth.mjs` and confirm the `@modelcontextprotocol/*` imports resolve)

## 3. Docs

- [x] 3.1 Update `AGENTS.md` Lambdas section: bundles are ESM (`type: module`), no `require`/`__dirname` in app code, banner shim lives in the esbuild target options; verify `pnpm exec nx format:check --all` passes
- [x] 3.2 Confirm no other doc names `.cjs` or CommonJS output (`grep -rn "cjs\|CommonJS" docs infra/README.md README.md AGENTS.md` returns nothing stale)

## 4. Verify and deploy

- [x] 4.1 Run `pnpm exec nx run-many -t lint typecheck test build` and `pnpm exec nx format:check --all` and verify all pass
- [x] 4.2 Run `pnpm exec nx run infra:preview` and verify it shows only `~code` updates for the 10 Lambdas plus the `migrate-database` Invocation replace (trigger hash): no other replaces or deletes, no `handler` diff, no data store touched
- [ ] 4.3 The owner deploys from an up-to-date `main` (after #114 is deployed), starting with the `infra:preview` read, then smoke-tests: bot reply, statement upload and import, an MCP tool call, sign-in
