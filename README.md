# Firma

**Open-source, self-hosted DocuSign alternative built for AI agents** — native **Streamable HTTP MCP** (`/mcp`) + **REST** (`/api/v1/*`), ESIGN Act & UETA compliant, with tamper-evident PDF flattening and zero-upload SHA-256 verification.

[![Live Demo](https://img.shields.io/badge/Live_Demo-firma--open.com-0f172a?style=flat-square)](https://firma-open.com/demo)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)](./LICENSE)
[![MCP Streamable HTTP](https://img.shields.io/badge/MCP-Streamable_HTTP-2563eb?style=flat-square)](#connecting-your-ai-agents-mcp)
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fmmajoris%2Ffirma&env=FIRMA_API_KEY,FIRMA_BASE_URL&envDescription=Generate%20FIRMA_API_KEY%20with%20openssl%20rand%20-hex%2032%20and%20set%20FIRMA_BASE_URL%20to%20your%20deployment%20URL.&stores=%5B%7B%22type%22%3A%22postgres%22%7D%5D)

👉 **[Try the 10-second live signing demo at firma-open.com/demo](https://firma-open.com/demo)** — draw or type a signature, download the real flattened 3-page PDF + Certificate of Completion, and verify its SHA-256 hash on [/verify](https://firma-open.com/verify). Zero signup, zero server storage.

🤖 **Try the public MCP sandbox (no deploy needed):** Point Claude Code, Cursor, or Antigravity at `https://firma-open.com/mcp` with `Authorization: Bearer firma_demo_sandbox` — create a document via `create_document`, get a real clickable signing link back in seconds, and sign it in your browser (auto-expires in 1 hour, no emails sent).

![Firma Landing Page](./docs/screenshots/landing.png)

---

## Why Firma?

Most e-signature tools are built around clunky web dashboards and per-envelope SaaS pricing. Firma flips the model:

- **AI agents handle orchestration** — draft agreements in Markdown/HTML or upload existing PDFs over **MCP** or **REST**, collect unique signing links, send reminders, void drafts, and download sealed PDFs without leaving your coding/agent harness.
- **Humans get a fast, zero-account signing experience** — clean rendered PDF, explicit ESIGN consent, drawn or typed ink signature, and instant sealed PDF download.
- **Cryptographic proof of integrity** — signatures are flattened into the PDF content stream (`pdf-lib`), sealed with a hash-chained **Certificate of Completion**, and verifiable locally in any browser via Web Crypto SHA-256 (your PDF never leaves your device).

| Interactive Signing Experience | Zero-Upload SHA-256 Verification |
|---|---|
| ![Firma Signing Demo](./docs/screenshots/demo-signing.png) | ![Firma Verification](./docs/screenshots/verify.png) |

---

## Legal & Cryptographic Guarantees

- **ESIGN Act (15 U.S.C. § 7001) & UETA Compliant**: Explicit electronic records disclosure & affirmative consent capture (versioned + timestamped), right-to-decline with recorded reason, and signer attribution.
- **Tamper-Evident Flattening**: Drawn or typed high-DPI signatures and placed fields are permanently burned into the PDF content stream (`pdf-lib`).
- **Certificate of Completion**: Every executed PDF appends a formal Certificate of Completion listing the original PDF SHA-256 fingerprint, all signer verification details (IP, User-Agent, ESIGN consent timestamp, UTC signing timestamp, signature snapshot), and the full audit log.
- **Cryptographic Hash-Chained Audit Trail**: Every audit event hashes its payload with the previous event's hash (`prev_hash` → `event_hash`).
- **Zero-Upload Public Verification (`/verify`)**: Any party can drop a signed PDF into `/verify` — hashed locally in the browser via Web Crypto SHA-256 — to prove it has not been altered by even a single byte.

> **Scope & tradeoffs:** Firma implements U.S. ESIGN / UETA electronic signatures (consent, attribution, flattened PDF, hash-chained audit trail, and SHA-256 tamper verification). It does **not** embed an X.509 / PAdES PKI certificate, so Adobe Acrobat will not show a green PKI banner and it is not EU Qualified eIDAS.

---

## Self-Hosting with Docker Compose (60 Seconds)

Run Firma + PostgreSQL on any VPS or homelab with zero third-party cloud storage required — PDFs and signatures are stored privately inside PostgreSQL (`firma_blobs`):

```bash
git clone https://github.com/mmajoris/firma.git
cd firma
export FIRMA_API_KEY=$(openssl rand -hex 32)
export FIRMA_BASE_URL=https://firma.example.com
docker compose up -d --build
```

Tables are auto-created on first request, and `/api/health` reports database & storage status.

---

## Self-Hosting on Vercel (2 Minutes)

### 1. Deploy & Domain
Click **Deploy with Vercel** above (prompts for `FIRMA_API_KEY`, `FIRMA_BASE_URL`, and attaches a PostgreSQL store), then add your domain (e.g. `firma.example.com`) in **Vercel Project → Settings → Domains**:
- **Subdomain CNAME**: `firma` → `cname.vercel-dns.com`
- **Apex A record**: `@` → `76.76.21.21`

### 2. Storage (PostgreSQL Required, Vercel Blob Optional)
1. **PostgreSQL** (required — Neon / Vercel Postgres injects `POSTGRES_URL` / `DATABASE_URL`; tables are auto-created on first request, or run `src/lib/db/schema.sql`). When `BLOB_READ_WRITE_TOKEN` is omitted, Firma automatically stores original PDFs, signed PDFs, and signature images **privately inside PostgreSQL** (`firma_blobs`).
2. **Vercel Blob** (optional — if you attach a Blob store for very large/high-volume PDFs, prefer a **private** Blob store; Firma automatically uses `access: "private"` when supported).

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
| `FIRMA_BLOB_ACCESS` | Optional | `private` (default auto) or `public` if using a legacy public Vercel Blob store |
| `FIRMA_ALLOW_PRIVATE_URLS` | Optional | `true` to allow private/localhost `pdf_url` or `webhook_url` on isolated internal networks (blocked by default for SSRF protection) |
| `FIRMA_DEMO_MODE` | Optional | `true` to enable the `/demo` signing sandbox and the 1-hour public MCP sandbox (`Bearer firma_demo_sandbox`) |
| `FIRMA_SANDBOX_API_KEY` | Optional | Custom public sandbox key when `FIRMA_DEMO_MODE=true` (defaults to `firma_demo_sandbox`) |

---

## Connecting Your AI Agents (MCP)

### Try the Public Sandbox MCP (No Deploy Required)
Test the full agent → signing link → sealed PDF loop in under a minute against the hosted sandbox (`1-hour` auto-expiry, emails & webhooks disabled):

```bash
claude mcp add --transport http firma-sandbox https://firma-open.com/mcp \
  --header "Authorization: Bearer firma_demo_sandbox"
```

*(Append any suffix like `firma_demo_sandbox_yourname` to isolate your `list_documents` view.)*

### Self-Hosted Production MCP
Firma exposes a stateless **Streamable HTTP MCP server** at `https://your-firma-domain.com/mcp` (see [docs/AGENT_INTEGRATION.md](./docs/AGENT_INTEGRATION.md) for Claude Code, Cursor, Antigravity, Windsurf, and `mcp-remote` guides).

```json
{
  "mcpServers": {
    "firma": {
      "url": "https://your-firma-domain.com/mcp",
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
curl -X POST https://your-firma-domain.com/api/v1/documents \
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
pnpm test:e2e    # Runs end-to-end MCP, signing, PDF flattening, demo, and SHA-256 verification suite
```

## Contributing

Contributions are welcome! Check out [CONTRIBUTING.md](./CONTRIBUTING.md) to get started locally.

## License

[MIT](./LICENSE)
