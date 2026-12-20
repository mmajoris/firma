# Firma — Agent & Harness Integration Handoff

Use this document to wire **Firma** (`https://firma.example.com`) into any AI agent harness (Claude Code, Codex, Cursor, Windsurf, OpenClaw, LangGraph, custom Node/Python bots, etc.).

Firma is an agent-first, ESIGN Act & UETA compliant electronic signature service. Agents upload PDFs or pass Markdown/HTML (auto-typeset to paginated US Letter PDFs) and receive unique human signing URLs (`https://firma.example.com/s/<token>`). Once all signers complete, Firma permanently flattens all signatures into the PDF, appends a **Certificate of Completion & Hash-Chained Audit Trail**, and seals the file with a SHA-256 fingerprint verifiable at `https://firma.example.com/verify`.

---

## 1. Endpoints & Authentication

- **Base URL**: `https://firma.example.com`
- **Streamable HTTP MCP Endpoint**: `https://firma.example.com/mcp` (stateless JSON-RPC 2.0, MCP spec `2025-03-26`)
- **REST API Base**: `https://firma.example.com/api/v1`
- **Health Check (public)**: `GET https://firma.example.com/api/health`
- **Public Verification Portal**: `https://firma.example.com/verify` (`GET /api/verify?id=<doc_id>` or `?sha256=<hash>`)
- **Hosted Public MCP Sandbox** (no deploy needed, 1-hour TTL, no emails sent): `https://firma-open.com/mcp` with `Authorization: Bearer firma_demo_sandbox`

All `/mcp` and `/api/v1/*` calls require:

```http
Authorization: Bearer <FIRMA_API_KEY>
```

(`X-API-Key: <FIRMA_API_KEY>` is also accepted.)

---

## 2. Wiring Into Your Harness

### Option A: Native Streamable HTTP MCP (Recommended)
Works with Claude Code, Cursor, Antigravity, Windsurf, and any MCP client supporting remote Streamable HTTP:

```json
{
  "mcpServers": {
    "firma": {
      "url": "https://firma.example.com/mcp",
      "headers": {
        "Authorization": "Bearer <FIRMA_API_KEY>"
      }
    }
  }
}
```

### Option B: Claude Code CLI One-Liner

```bash
claude mcp add --transport http firma https://firma.example.com/mcp \
  --header "Authorization: Bearer <FIRMA_API_KEY>"
```

### Option C: Stdio-Only MCP Harnesses (`mcp-remote` Bridge)
If a harness only supports stdio MCP servers:

```json
{
  "mcpServers": {
    "firma": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://firma.example.com/mcp",
        "--header",
        "Authorization: Bearer <FIRMA_API_KEY>"
      ]
    }
  }
}
```

### Option D: Plain HTTP / REST (No MCP Required)
If your harness prefers direct HTTP tool calls or shell scripts, use the REST API in Section 4.

---

## 3. MCP Tools Reference

All 8 tools are exposed on `https://firma.example.com/mcp`:

| Tool | Required Args | Optional Args | Purpose |
|---|---|---|---|
| `create_document` | `title`, `signers` (`[{ name, email, role?, signing_order? }]`), and **one of** `markdown` / `html` / `pdf_base64` / `pdf_url` | `description`, `fields`, `sequential_signing`, `sender_name`, `sender_email`, `webhook_url`, `expires_in_days`, `send_email`, `metadata` | Creates document, returns `id`, `original_pdf_sha256`, and `signers[].signing_url` |
| `list_documents` | — | `status`, `limit`, `offset` | Lists documents (`pending`, `in_progress`, `completed`, `declined`, `voided`, `expired`) |
| `get_document` | `document_id` | — | Full document status, signers, signing links, hashes, audit events, and chain integrity |
| `get_signing_links` | `document_id` | — | Returns signing URLs and statuses for all signers |
| `send_reminder` | `document_id`, `signer` (email or `sgn_...`) | — | Re-sends invite email (if Resend configured) and returns active signing URL |
| `void_document` | `document_id`, `reason` | — | Voids an active (non-completed) document |
| `get_signed_pdf` | `document_id` | `include_base64` (bool, default `false`) | Returns download URL, `signed_pdf_sha256`, `verify_url`, and optionally `pdf_base64` |
| `verify_document` | `document_id` **or** `sha256` | — | Verifies authenticity, SHA-256 fingerprint match, and hash-chained audit trail |

### Signing Modes
- **Default (`signature_block`)**: Omit `fields`. Firma automatically appends a formal **Execution & Signature Page** plus the **Certificate of Completion** when completed. Best for Markdown/HTML and most PDFs.
- **Placed Fields (`placed_fields`)**: Pass `fields: [{ signer_email, type, label?, required?, page, x, y, width, height }]`, where `type` is `signature | initials | date | text | checkbox`, `page` is 1-indexed, and `x, y, width, height` are normalized `0..1` fractions from the top-left of the page.
- **Large PDFs (> 3 MB)**: Vercel serverless requests cap at 4.5 MB, so pass `pdf_url` instead of `pdf_base64` for PDFs larger than ~3 MB.

---

## 4. REST API Reference

### Create Document (Markdown → Auto-Typeset PDF)
```bash
curl -sS -X POST https://firma.example.com/api/v1/documents \
  -H "Authorization: Bearer $FIRMA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Mutual Non-Disclosure Agreement",
    "description": "Please review and sign before kickoff.",
    "markdown": "# Mutual NDA\n\nTerms go here...",
    "sender_name": "Acme LLC",
    "signers": [
      { "name": "Jane Doe", "email": "jane@example.com", "role": "Client" }
    ]
  }'
```

### Create Document (Local PDF → Base64)
```bash
PDF_B64=$(base64 < contract.pdf | tr -d '\n')
curl -sS -X POST https://firma.example.com/api/v1/documents \
  -H "Authorization: Bearer $FIRMA_API_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"title\":\"Service Agreement\",\"pdf_base64\":\"$PDF_B64\",\"signers\":[{\"name\":\"Jane Doe\",\"email\":\"jane@example.com\"}]}"
```

### Other Endpoints
- `GET /api/v1/documents?status=pending&limit=25` — list documents
- `GET /api/v1/documents/<doc_id>` — full details + signing links + audit trail
- `GET /api/v1/documents/<doc_id>/pdf` — download finalized signed PDF (`?type=original` for unsigned PDF)
- `POST /api/v1/documents/<doc_id>/remind` — body: `{"signer":"jane@example.com"}`
- `POST /api/v1/documents/<doc_id>/void` — body: `{"reason":"Superseded by v2"}`
- `GET /api/verify?id=<doc_id>` or `GET /api/verify?sha256=<64-hex>` — public tamper verification

---

## 5. Webhooks

Pass `webhook_url` per document (or configure `FIRMA_WEBHOOK_URL` in Vercel). Firma POSTs JSON with headers:
- `X-Firma-Event`: `signer.viewed` | `signer.signed` | `signer.declined` | `document.completed` | `document.voided`
- `X-Firma-Timestamp`: ISO-8601 UTC timestamp
- `X-Firma-Signature`: `sha256=<hmac_sha256_hex(FIRMA_WEBHOOK_SECRET, raw_body)>` (when `FIRMA_WEBHOOK_SECRET` is set)

Payload shape:
```json
{
  "event": "document.completed",
  "timestamp": "2026-12-01T20:30:00.000Z",
  "data": {
    "document_id": "doc_...",
    "title": "Mutual Non-Disclosure Agreement",
    "completed_at": "2026-12-01T20:30:00.000Z",
    "original_pdf_sha256": "...",
    "signed_pdf_sha256": "...",
    "verify_url": "https://firma.example.com/verify?id=doc_...",
    "signers": [{ "id": "sgn_...", "name": "Jane Doe", "email": "jane@example.com", "signed_at": "..." }]
  }
}
```

---

## 6. Drop-In Skill / Instruction Block for Other Harnesses

Copy the block below into your other harness's `SKILL.md`, `AGENTS.md`, `CLAUDE.md`, or system instructions:

```markdown
## Firma E-Signature (firma.example.com)

When the user asks to put a document on Firma, send something for someone to sign, check signature status, remind a signer, void an agreement, or download a signed PDF, use the `firma` MCP server (or REST API at `https://firma.example.com/api/v1/documents` with `Authorization: Bearer $FIRMA_API_KEY`).

1. **Uploading / Sending**:
   - Local PDF file -> base64-encode and pass as `pdf_base64`.
   - Markdown / drafted text -> pass directly as `markdown` (Firma auto-typesets it to a legal PDF).
   - HTML -> pass as `html`; public PDF link -> pass as `pdf_url`.
   - Provide `title` and `signers: [{ name, email, role?, signing_order? }]`.
   - Use `sequential_signing: true` only when signers must sign in a specific order.
   - Omit `fields` unless exact PDF field coordinates (`0..1` top-left fractions) were requested; by default Firma appends a clean Execution & Signature Page + Certificate of Completion.
   - Always return the Document ID (`doc_...`), every signer's clickable signing link (`https://firma.example.com/s/<token>`), and whether an invite email was sent.

2. **Tracking, Reminders, Voiding, Downloading**:
   - Status: `list_documents` or `get_document(document_id)` / `get_signing_links(document_id)`.
   - Reminder: `send_reminder(document_id, signer_email)`.
   - Cancel: `void_document(document_id, reason)`.
   - Signed copy: `get_signed_pdf(document_id, include_base64=true)` to save locally, or return `download_signed_url` + `signed_pdf_sha256` + `verify_url`.
   - Verification: `verify_document(document_id | sha256)` or `https://firma.example.com/verify`.
```
