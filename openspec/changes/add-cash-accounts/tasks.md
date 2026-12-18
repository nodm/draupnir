## 1. Shared

- [x] 1.1 Add migration `0022-add-cash-bank` and register it; verify with its spec that cash is accepted and existing rows survive
- [x] 1.2 Add `CASH_BANK`, `createCashAccount` and `setCashBalance`; verify pglite tests for up, down, unchanged, viewer, stranger and bank account
- [x] 1.3 Return a null masked IBAN for cash in `list_accounts`; verify its test

## 2. Guards

- [x] 2.1 Refuse cash accounts in rebuild and backfill; verify a test keeps the rows
- [x] 2.2 Leave cash accounts out of statement upload and `/coverage`; verify bot tests

## 3. Bot

- [x] 3.1 Add Cash to `/newaccount`; verify dialogue tests
- [x] 3.2 Add `/cash` and wire it into the worker and help text; verify dialogue tests
- [x] 3.3 Show cash accounts without IBAN or reconciliation; verify format tests

## 4. Docs and checks

- [x] 4.1 Update `docs/data-model.md`; verify `dataModelDoc.spec.ts` passes
- [x] 4.2 Update `docs/telegram-bot.md` with `/cash` and the BotFather command list; verify by reading it
- [x] 4.3 Run lint, typecheck, test, build and `format:check --all`; verify all pass

## 5. Deploy (user)

- [ ] 5.1 After merge, read `infra:preview` (no replaces), run `infra:up`, add `/cash` in BotFather, create a cash account and check it over MCP
