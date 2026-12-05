# ADR-0012: MCP Client Authorization via a Thin OAuth Shim over Cognito

## Status

Accepted

## Date

2026-11-07

## Deciders

Dmytro Novikov

## Context

[ADR-0001](./0001-mcp-transport.md) and [ADR-0002](./0002-auth-request-flow.md) left open how
MCP clients (Claude Desktop, claude.ai, Claude Code) authorize against Cognito. Clients expect to
discover the authorization server from the MCP URL (RFC 9728, RFC 8414/OIDC), register themselves
(DCR or CIMD), and send the RFC 8707 `resource` parameter. Cognito offers none of discovery for
the resource, DCR or `resource` support, and its access tokens carry no audience.

Verified on prod (2026-11-07): Cognito accepts `resource` on `/oauth2/authorize` but then issues a
code that `/oauth2/token` rejects with `invalid_grant`; without `resource` on authorize the flow
works, and `resource` on the token request is harmless only if the authorize request had none.
Cognito also accepts `http://127.0.0.1:<port>` and `http://localhost:<port>` callback URLs.

## Decision

A thin shim on the MCP API, served from a custom domain (`mcp.draupnir.nodm.name`), in front of
Cognito. It is not a full OAuth proxy.

- **Discovery:** `GET /.well-known/oauth-protected-resource[/mcp]`, `/.well-known/oauth-authorization-server`
  and `/.well-known/openid-configuration`. A `401` from `/mcp` carries
  `WWW-Authenticate: Bearer resource_metadata="…"` (an API Gateway gateway response).
- **Registration:** `POST /register` creates (or reuses, by a hash of the sorted redirect URIs) a
  public Cognito app client named `mcp-dcr-<hash>`, Google as the only identity provider, PKCE,
  only for allowlisted redirect URIs (claude.ai and claude.com callbacks, loopback), capped at 25
  clients, throttled, with narrow IAM on the user pool.
- **`GET /authorize`:** a `302` to Cognito's authorize endpoint with `resource` removed.
- **`POST /token`:** forwards `authorization_code` and `refresh_token` grants to Cognito with
  `resource` removed, relays the response without `id_token` (defence in depth only, see Deviations), logs nothing and holds no state.
- **Access tokens:** `/mcp` requires an OAuth scope (`openid`) on the method, so the authorizer
  validates access tokens; an ID token no longer authenticates (breaking).
- **CIMD** is not supported; DCR covers the target clients.

## Deviations and Consequences

- Tokens are not audience-bound to the MCP server (Cognito ignores `resource`), so `/mcp` relies on
  signature, issuer and scope, not an audience check. Compensating controls: the pre-sign-up email
  allowlist, and every tool runs as the caller's `sub` under row-level security.
- An ID token from the pool also authenticates against the other APIs. Stripping `id_token` in
  `/token` is not a control: a public client can call Cognito's token endpoint directly. Keeping
  MCP-client tokens away from the other APIs must be enforced there (follow-up issue).
- `/authorize` and `/token` see codes and tokens in transit. They are small, stateless and
  covered by tests; the alternative (a full proxy with its own callback and token exchange) was
  rejected as the highest-risk code in the system.
- RFC 9207: the metadata does not advertise `authorization_response_iss_parameter_supported`, and
  the redirect to the client is Cognito's own, so the shim adds no `iss`. Per the 2026-07-28 spec
  clients validate `iss` only if present or advertised; not verified against each client.
- Registered clients live outside Pulumi state. A client that uses a new loopback port on each
  login creates a client per port and can exhaust the cap of 25; remove stale clients with:

  ```
  aws cognito-idp list-user-pool-clients --user-pool-id <pool> --max-results 60 \
    --query "UserPoolClients[?starts_with(ClientName,'mcp-dcr-')].ClientId" --output text \
    | xargs -n1 aws cognito-idp delete-user-pool-client --user-pool-id <pool> --client-id
  ```

- The `execute-api` URL was left enabled at first. On 2026-11-13 it was disabled
  ([add-api-throttle-defaults](../../openspec/changes/archive/2026-11-13-add-api-throttle-defaults/design.md)), so the
  MCP API is reachable only on `mcp.draupnir.nodm.name`. Moving the other APIs to
  `draupnir.nodm.name` is a separate change.

### Note, 2026-11-14 ([harden-mcp-oauth-endpoints](../../openspec/changes/archive/2026-11-14-harden-mcp-oauth-endpoints/design.md))

- **Loopback registration is dropped.** `/register` accepts only the claude.ai and claude.com
  callbacks. Any `http` loopback callback on any port created a new client, so anonymous callers
  could use up the cap of 25 and block every new client. Local tools connect through the claude.ai
  connector instead, so `claude mcp add --transport http` no longer works. The stale-loopback
  cleanup paragraph above no longer applies. The two loopback clients from the 2026-11-07 test are
  deleted by hand after the deploy.
- **The ID-token deviation is resolved.** `remove-ingestion-api` left the MCP API as the only one
  with a user pool authorizer (pinned by `infra/src/guardrails.spec.ts`), and it accepts access
  tokens only.
- **Discovery needs no function.** API Gateway serves the four discovery documents itself, and
  `/authorize` and the discovery routes are throttled at 1 request per second.

### Note, 2026-12-05: ChatGPT connects with a hand-made client

- ChatGPT's callback is `https://chatgpt.com/connector/oauth/<callback_id>`, one per connector.
  It uses the stable `https://chatgpt.com/connector_platform_oauth_redirect` only when the server
  advertises RFC 9207 `iss` support, which this shim cannot (Cognito redirects to the client itself).
  CIMD is not advertised either, so the form defaults to "User-Defined OAuth Client".
- DCR does not work for ChatGPT: `/register` rejects its callback (`invalid_redirect_uri`).
- ChatGPT therefore uses a public Cognito client created by hand (`chatgpt-manual`, Google only,
  no secret, token auth method `none`), outside Pulumi state. Steps:
  [infra/README.md](../../infra/README.md#connecting-chatgpt). Recreating the connector changes the
  callback ID, so the client's callback URL must be updated.
- **Decision: ChatGPT callbacks are not allowed in `/register`.** Not debt; the manual client is
  the better design here.
  - A pattern allowlist (`^https://chatgpt\.com/connector/oauth/[A-Za-z0-9_-]+$`) lets anonymous
    callers create clients up to the cap of 25 and block claude.ai registration (the loopback
    problem above).
  - An exact-URL allowlist needs a code change and a full redeploy (any change under `shared/`
    redeploys every Lambda) on every reconnect.
  - The manual client costs one `aws cognito-idp update-user-pool-client` call per reconnect
    (rare: two users, one connector), with the same protections: Google only, pre-sign-up email
    allowlist, RLS.
  - The client stays outside Pulumi on purpose: reconnecting would then need a deploy, and the
    README steps already make it reproducible. Revisit if the pool is rebuilt or more manual
    clients appear.
  - Revisit `/register` only if: ChatGPT can use the stable
    `connector_platform_oauth_redirect` (needs RFC 9207 `iss` support, which this shim cannot add),
    Cognito gains DCR or CIMD, or more than a few ChatGPT connectors are needed.

## Options Considered

| Option                       | Handles `resource` | Risk                      | Notes                        |
| ---------------------------- | ------------------ | ------------------------- | ---------------------------- |
| **Thin shim (chosen)**       | Strips it          | Small, stateless code     | Verified on prod             |
| Full OAuth proxy             | Yes                | Highest (state, exchange) | Not needed                   |
| Metadata only, manual client | No                 | Low                       | Breaks random loopback ports |

## Action Items

- [ ] Remove or raise the cap if clients are found to exhaust it (see task 4.1 notes).
- [ ] Revisit if Cognito gains DCR, CIMD or `resource` support.
