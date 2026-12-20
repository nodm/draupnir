## 1. Types and module settings

- [ ] 1.1 Bump root `@types/node` to `^26` and verify `pnpm i` succeeds and `pnpm exec nx run-many -t typecheck` passes for every project
- [ ] 1.2 Set `"type": "module"` in `bot`, `ingestion`, `mcp`, `shared` and `infra` `package.json`, and `module: esnext` in their `tsconfig.json`; verify `pnpm exec nx run-many -t lint typecheck` passes
- [ ] 1.3 Replace `__dirname` with `import.meta.dirname` in the specs that use it (`grep -rl __dirname` over `bot ingestion mcp shared infra` returns nothing) and verify `pnpm exec nx run-many -t test` passes, including the pglite-backed projects

## 2. ESM bundles

- [ ] 2.1 In `bot`, `ingestion`, `mcp` and both `infra` esbuild targets set `format: ["esm"]` and `esbuildOptions.outExtension` `.js` → `.mjs`; add the `createRequire` banner (and `__filename`/`__dirname`) through `esbuildOptions` on the `thirdParty` targets; verify `pnpm exec nx run-many -t build` succeeds
- [ ] 2.2 Point the migration checksum in `infra/lib/databaseMigrations.ts` at `migrateDatabase.mjs`; verify `pnpm exec nx test infra` and `nx typecheck infra` pass
- [ ] 2.3 Smoke-run every bundle: for each `dist/<app>/*.mjs` entry point, `node --input-type=module -e "import('./<file>').then(m => console.log(typeof m.handler))"` prints `function` with no `require`/`Dynamic require` error; assert no `.cjs` in `dist/` and that Pulumi `handler` strings are unchanged
- [ ] 2.4 Verify `mcp:install-deps` still produces a working `dist/mcp` (`pnpm exec nx run mcp:install-deps`, then import `handler.mjs` and `oauth.mjs` and confirm the `@modelcontextprotocol/*` imports resolve)

## 3. Docs

- [ ] 3.1 Update `AGENTS.md` Lambdas section: bundles are ESM (`type: module`), no `require`/`__dirname` in app code, banner shim lives in the esbuild target options; verify `pnpm exec nx format:check --all` passes
- [ ] 3.2 Confirm no other doc names `.cjs` or CommonJS output (`grep -rn "cjs\|CommonJS" docs infra/README.md README.md AGENTS.md` returns nothing stale)

## 4. Verify and deploy

- [ ] 4.1 Run `pnpm exec nx run-many -t lint typecheck test build` and `pnpm exec nx format:check --all` and verify all pass
- [ ] 4.2 Run `pnpm exec nx run infra:preview` and verify it shows only `~code` updates for the 10 Lambdas plus the `migrate-database` invocation re-run: no replaces or deletes, no `handler` or `runtime` diff, no data store touched
- [ ] 4.3 The owner deploys from an up-to-date `main` (after #114 is deployed), starting with the `infra:preview` read, then smoke-tests: bot reply, statement upload and import, an MCP tool call, sign-in
