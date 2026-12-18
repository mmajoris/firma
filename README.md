# Firma

Agent-first, legally binding electronic signature platform — **live docs & interactive signing demo at [firma-open.com](https://firma-open.com)** ([try the sandbox →](https://firma-open.com/demo)).

No admin dashboard clutter — your AI agents create, send, track, void, and retrieve signed documents directly over **Streamable HTTP MCP** (`/mcp`) or **REST** (`/api/v1/*`), while human signers get a fast, trustworthy signing experience (`/s/<token>`) and zero-upload SHA-256 verification (`/verify`).

## Legal & Cryptographic Guarantees

- **ESIGN Act (15 U.S.C. § 7001) & UETA Compliant**: Explicit electronic records disclosure & affirmative consent capture (versioned + timestamped), right-to-decline with recorded reason, and signer attribution.
- **Tamper-Evident Flattening**: Drawn or typed high-DPI signatures and placed fields are permanently burned into the PDF content stream (`pdf-lib`).
- **Certificate of Completion**: Every executed PDF appends a formal Certificate of Completion listing the original PDF SHA-256 fingerprint, all signer verification details (IP, User-Agent, ESIGN consent timestamp, UTC signing timestamp, signature snapshot), and the full audit log.
- **Cryptographic Hash-Chained Audit Trail**: Every audit event hashes its payload with the previous event's hash (`prev_hash` → `event_hash`).
- **Zero-Upload Public Verification (`/verify`)**: Any party can drop a signed PDF into `/verify` — hashed locally in the browser via Web Crypto SHA-256 — to prove it has not been altered by even a single byte.

---

## Deploying to Vercel (`firma.example.com`)

### 1. DNS Record
In your DNS provider for `example.com`, either of these works on Vercel:
- **A record**: `firma` → `76.76.21.21`
- **CNAME record**: `firma` → `cname.vercel-dns.com` (Vercel's recommended default for subdomains so routing adapts automatically if edge IPs change)

Then add `firma.example.com` in **Vercel Project → Settings → Domains**.

### 2. Storage (Vercel Marketplace / Storage Tab)
Attach two Vercel-native stores to the project (Vercel automatically injects their env vars):
1. **PostgreSQL** (e.g., **Prisma Postgres** from Vercel Marketplace → injects `POSTGRES_URL` / `DATABASE_URL`; tables are auto-created on first request, or run `src/lib/db/schema.sql`).
2. **Vercel Blob** (Storage → Blob → injects `BLOB_READ_WRITE_TOKEN`).

### 3. Environment Variables
Set these in **Vercel Project → Settings → Environment Variables**:

| Variable | Required | Example |
|---|---|---|
| `FIRMA_API_KEY` | **Yes** | Output of `openssl rand -hex 32` |
| `FIRMA_BASE_URL` | **Yes** | `https://firma.example.com` |
| `FIRMA_ORG_NAME` | Optional | `Acme LLC` |
| `RESEND_API_KEY` | Optional | `re_...` (enables auto invite emails + signed PDF receipts) |
| `FIRMA_FROM_EMAIL` | Optional | `Firma <sign@firma.example.com>` |
| `FIRMA_WEBHOOK_URL` | Optional | `https://your-agent-webhook.example.com/firma` |
| `FIRMA_WEBHOOK_SECRET` | Optional | HMAC-SHA256 signing secret (`X-Firma-Signature`) |
| `FIRMA_DEMO_MODE` | Optional | `true` to enable the stateless interactive `/demo` signing sandbox |

---

## Connecting Your AI Agents (MCP)

Firma exposes a stateless **Streamable HTTP MCP server** at:

```
https://firma.example.com/mcp
```

### Example MCP Client Config (Claude Code / Cursor / Antigravity / Windsurf)

```json
{
  "mcpServers": {
    "firma": {
      "url": "https://firma.example.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_FIRMA_API_KEY"
      }
    }
  }
}
```

### Available MCP Tools

| Tool | Description |
|---|---|
| `create_document` | Create a document from `markdown`, `html`, `pdf_base64`, or `pdf_url` with 1+ signers (parallel or sequential) and optional `fields`. Returns unique signing URLs. |
| `list_documents` | List documents filtered by `status` (`pending`, `in_progress`, `completed`, `declined`, `voided`, `expired`). |
| `get_document` | Inspect full document status, signer progress, signing links, SHA-256 hashes, and audit chain integrity. |
| `get_signing_links` | Quickly fetch all signer statuses and signing URLs for a document. |
| `send_reminder` | Re-send email invite (if Resend configured) and return active signing link. |
| `void_document` | Void an active document with a recorded reason. |
| `get_signed_pdf` | Get the signed PDF download URL (and optional `include_base64: true` bytes) + SHA-256 hash. |
| `verify_document` | Verify a document by `document_id` or `sha256` hash. |

---

## REST API Quick Example

```bash
curl -X POST https://firma.example.com/api/v1/documents \
  -H "Authorization: Bearer $FIRMA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Consulting Agreement",
    "markdown": "# Consulting Agreement\n\nServices and terms...",
    "sender_name": "Acme LLC",
    "signers": [
      { "name": "Jane Doe", "email": "jane@example.com", "role": "Client" }
    ]
  }'
```

---

## Local Development & Testing

```bash
pnpm install
pnpm dev         # Uses .firma-data/ locally if DATABASE_URL & BLOB_READ_WRITE_TOKEN are unset
pnpm test:e2e    # Runs end-to-end MCP, signing, PDF flattening, and SHA-256 verification suite
```
