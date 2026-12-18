# Contributing to Firma

Thanks for your interest in contributing to Firma!

## Local Setup

```bash
pnpm install
pnpm dev
```

When `DATABASE_URL` and `BLOB_READ_WRITE_TOKEN` are unset, Firma automatically uses a local JSON & filesystem store in `.firma-data/` (gitignored), so you can develop and test everything offline without external services.

To enable the stateless interactive `/demo` sandbox locally, set:

```bash
FIRMA_DEMO_MODE=true pnpm dev
```

## Running Checks

Before opening a pull request, please verify:

```bash
pnpm typecheck
pnpm build
pnpm test:e2e
```

## Guidelines

- Keep PRs focused and small where possible.
- Never break cryptographic verification or audit-chain hash compatibility (`computeAuditEventHash` / `verifyAuditChain`).
- Add or update coverage in `scripts/test-e2e.ts` for new endpoints, MCP tools, or PDF signing behaviors.
- Keep secrets, personal emails, and instance-specific domains out of code, tests, and docs.
