## MODIFIED Requirements

### Requirement: Lambda apps bundle with esbuild, aws-sdk external
The `bot`, `ingestion` and `mcp` build targets, and the `infra` targets that build the
`migrate-database` and pre-sign-up-trigger Lambdas, SHALL bundle each Lambda handler entry
point with esbuild, targeting the Node.js platform, and SHALL emit ES modules (not
CommonJS). They SHALL exclude `@aws-sdk/*` packages from the bundle (marked external). The
`mcp` build SHALL also mark `@modelcontextprotocol/*` external; those packages are
installed next to the bundle instead.

#### Scenario: Build output excludes aws-sdk
- **WHEN** a developer runs `nx build ingestion` (or `nx build bot`, `nx build mcp`)
- **THEN** the resulting bundle contains the handler code but does not inline any
  `@aws-sdk/*` package source

#### Scenario: Bundles are ES modules
- **WHEN** a developer builds any Lambda target
- **THEN** every entry point in its output directory is a `.mjs` file, and none is `.cjs`

#### Scenario: Handler loads under Node 26
- **WHEN** a built handler entry point is imported with `node` 26 outside Lambda
- **THEN** the import succeeds and exports `handler`, with no `require is not defined` or
  `Dynamic require` error
