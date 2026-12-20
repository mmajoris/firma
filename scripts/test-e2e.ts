/**
 * End-to-end integration test for Firma:
 * - MCP Streamable HTTP protocol (initialize, tools/list, tools/call)
 * - Bearer API key authentication enforcement
 * - Markdown -> legal PDF typesetting
 * - Sequential multi-signer flow (blocking out-of-order signer, unlocking next)
 * - ESIGN consent & PNG signature flattening + Execution Page + Certificate of Completion
 * - SHA-256 verification via /api/verify & MCP verify_document
 * - Placed-fields mode with existing PDF bytes
 * - Void & decline flows
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";

const TEST_API_KEY = "test-firma-secret-key-12345";
const TEST_DATA_DIR = ".firma-test-e2e";
process.env.FIRMA_API_KEY = TEST_API_KEY;
process.env.FIRMA_BASE_URL = "https://firma.example.com";
process.env.FIRMA_LOCAL_DATA_DIR = TEST_DATA_DIR;
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.RESEND_API_KEY;

// Minimal valid 1x1 transparent PNG
const SAMPLE_PNG_BASE64 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function main() {
  // Clean previous test state
  await fs.rm(path.resolve(process.cwd(), TEST_DATA_DIR), { recursive: true, force: true });

  // Import route handlers directly so we test the exact Next.js HTTP handlers in-process!
  const mcpRoute = await import("../src/app/mcp/route");
  const docsRoute = await import("../src/app/api/v1/documents/route");
  const docPdfRoute = await import("../src/app/api/v1/documents/[id]/pdf/route");
  const signSessionRoute = await import("../src/app/api/sign/[token]/route");
  const signCompleteRoute = await import("../src/app/api/sign/[token]/complete/route");
  const signDeclineRoute = await import("../src/app/api/sign/[token]/decline/route");
  const verifyRoute = await import("../src/app/api/verify/route");
  const adminLoginRoute = await import("../src/app/api/admin/login/route");
  const settingsRoute = await import("../src/app/api/v1/settings/route");

  const mcpCall = async (body: unknown, auth = true) => {
    const req = new Request("https://firma.example.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(auth ? { Authorization: `Bearer ${TEST_API_KEY}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return mcpRoute.POST(req);
  };

  console.log("1. Testing API key enforcement on /mcp...");
  const unauthRes = await mcpCall({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
  }, false);
  assert.equal(unauthRes.status, 401, "Expected 401 without Bearer token");

  console.log("2. Testing MCP initialize & tools/list...");
  const initRes = await mcpCall({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "firma-e2e", version: "1.0.0" },
    },
  });
  assert.equal(initRes.status, 200);
  const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
  assert.equal(initJson.result.serverInfo.name, "firma");

  const toolsRes = await mcpCall({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
  });
  assert.equal(toolsRes.status, 200);
  const toolsJson = (await toolsRes.json()) as { result: { tools: Array<{ name: string }> } };
  const toolNames = toolsJson.result.tools.map((t) => t.name);
  assert.ok(toolNames.includes("create_document"));
  assert.ok(toolNames.includes("get_signed_pdf"));
  assert.ok(toolNames.includes("verify_document"));
  console.log(`   -> Exposed ${toolNames.length} MCP tools: ${toolNames.join(", ")}`);

  console.log("3. Testing MCP create_document (Markdown + sequential 2 signers)...");
  const createRes = await mcpCall({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "create_document",
      arguments: {
        title: "Mutual Non-Disclosure Agreement",
        description: "Please review and sign before project kickoff.",
        markdown: `# Mutual Non-Disclosure Agreement\n\nThis Agreement is entered into as of the Effective Date.\n\n## 1. Confidential Information\n\nEach party agrees to hold Confidential Information in strict confidence.\n\n- Technical specifications and source code\n- Pricing, business plans, and customer lists\n\n## 2. Term\n\nThis Agreement remains in effect for three (3) years.\n`,
        sequential_signing: true,
        sender_name: "Alex Rivera",
        sender_email: "alex@example.com",
        signers: [
          { name: "Alice Founder", email: "alice@example.com", role: "Client", signing_order: 1 },
          { name: "Bob Engineer", email: "bob@example.com", role: "Contractor", signing_order: 2 },
        ],
      },
    },
  });
  assert.equal(createRes.status, 200);
  const createPayload = (await createRes.json()) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  assert.ok(!createPayload.result.isError, `MCP create_document errored: ${createPayload.result.content[0]?.text}`);
  const createdDoc = JSON.parse(createPayload.result.content[0].text);
  assert.equal(createdDoc.status, "pending");
  assert.equal(createdDoc.signing_mode, "signature_block");
  assert.equal(createdDoc.signers.length, 2);
  assert.equal(createdDoc.signers[0].status, "pending");
  assert.equal(createdDoc.signers[1].status, "waiting");

  const token1 = createdDoc.signers[0].signing_url.split("/s/")[1];
  const token2 = createdDoc.signers[1].signing_url.split("/s/")[1];
  assert.ok(token1 && token2);
  console.log(`   -> Created ${createdDoc.id} (${createdDoc.page_count} page, sha256=${createdDoc.original_pdf_sha256.slice(0, 12)}...)`);

  console.log("4. Verifying sequential signing blocks Signer #2 before Signer #1...");
  const earlySignRes = await signCompleteRoute.POST(
    new Request(`https://firma.example.com/api/sign/${token2}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.22" },
      body: JSON.stringify({
        esign_consent: true,
        signed_name: "Bob Engineer",
        signature_type: "type",
        signature_png_base64: SAMPLE_PNG_BASE64,
      }),
    }),
    { params: Promise.resolve({ token: token2 }) }
  );
  assert.equal(earlySignRes.status, 400, "Signer #2 should be blocked while waiting");

  console.log("5. Signer #1 views & signs...");
  const view1Res = await signSessionRoute.GET(
    new Request(`https://firma.example.com/api/sign/${token1}`, {
      headers: { "x-forwarded-for": "198.51.100.10", "user-agent": "FirmaTestBrowser/1.0" },
    }),
    { params: Promise.resolve({ token: token1 }) }
  );
  assert.equal(view1Res.status, 200);

  const sign1Res = await signCompleteRoute.POST(
    new Request(`https://firma.example.com/api/sign/${token1}/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "198.51.100.10",
        "user-agent": "FirmaTestBrowser/1.0",
      },
      body: JSON.stringify({
        esign_consent: true,
        signed_name: "Alice Founder",
        signed_title: "CEO, Example Corp",
        signature_type: "type",
        signature_typed_text: "Alice Founder",
        signature_font: "dancing",
        signature_png_base64: SAMPLE_PNG_BASE64,
      }),
    }),
    { params: Promise.resolve({ token: token1 }) }
  );
  assert.equal(sign1Res.status, 200);
  const sign1Data = (await sign1Res.json()) as { document_completed: boolean; status: string };
  assert.equal(sign1Data.document_completed, false);
  assert.equal(sign1Data.status, "in_progress");

  console.log("6. Signer #2 now unlocked -> views & signs -> completes document...");
  const sign2Res = await signCompleteRoute.POST(
    new Request(`https://firma.example.com/api/sign/${token2}/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.22",
        "user-agent": "FirmaTestMobile/2.0",
      },
      body: JSON.stringify({
        esign_consent: true,
        signed_name: "Bob Engineer",
        signed_title: "Principal Consultant",
        signature_type: "draw",
        signature_png_base64: SAMPLE_PNG_BASE64,
      }),
    }),
    { params: Promise.resolve({ token: token2 }) }
  );
  assert.equal(sign2Res.status, 200);
  const sign2Data = (await sign2Res.json()) as {
    document_completed: boolean;
    signed_pdf_sha256: string;
  };
  assert.equal(sign2Data.document_completed, true);
  assert.equal(sign2Data.signed_pdf_sha256.length, 64);

  console.log("7. Downloading signed PDF & verifying SHA-256 + appended Execution & Audit pages...");
  const pdfDownloadRes = await docPdfRoute.GET(
    new Request(`https://firma.example.com/api/v1/documents/${createdDoc.id}/pdf`, {
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    }),
    { params: Promise.resolve({ id: createdDoc.id }) }
  );
  assert.equal(pdfDownloadRes.status, 200);
  const signedPdfBytes = Buffer.from(await pdfDownloadRes.arrayBuffer());
  const computedSha = crypto.createHash("sha256").update(signedPdfBytes).digest("hex");
  assert.equal(computedSha, sign2Data.signed_pdf_sha256, "Downloaded PDF SHA-256 must match");

  const parsedSignedPdf = await PDFDocument.load(signedPdfBytes);
  // Original 1 page + Execution & Signature Page + Certificate of Completion = >= 3 pages
  assert.ok(
    parsedSignedPdf.getPageCount() >= 3,
    `Expected >= 3 pages (original + execution + certificate), got ${parsedSignedPdf.getPageCount()}`
  );
  console.log(`   -> Finalized PDF has ${parsedSignedPdf.getPageCount()} pages, SHA-256 verified!`);

  console.log("8. Verifying public /api/verify by SHA-256 & hash-chained audit integrity...");
  const verifyRes = await verifyRoute.GET(
    new Request(`https://firma.example.com/api/verify?sha256=${computedSha}`)
  );
  assert.equal(verifyRes.status, 200);
  const verifyJson = (await verifyRes.json()) as {
    verified: boolean;
    matched_by: string;
    audit_chain: { valid: boolean; count: number };
  };
  assert.equal(verifyJson.verified, true);
  assert.equal(verifyJson.matched_by, "signed_pdf_sha256");
  assert.equal(verifyJson.audit_chain.valid, true);
  assert.ok(verifyJson.audit_chain.count >= 6);
  console.log(`   -> Audit chain verified (${verifyJson.audit_chain.count} hash-chained events)`);

  console.log("8b. Verifying audit hash chain survives Postgres JSONB key reordering...");
  const { computeAuditEventHash } = await import("../src/lib/crypto");
  const h1 = computeAuditEventHash({
    id: "evt_test",
    document_id: "doc_test",
    signer_id: null,
    event_type: "document.created",
    actor_name: "Alex",
    actor_email: null,
    ip_address: "1.2.3.4",
    user_agent: "test",
    details: { z_key: 1, a_key: 2, nested: { b: true, a: false } },
    prev_hash: null,
    created_at: "2026-12-02T00:00:00.000Z",
  });
  const h2 = computeAuditEventHash({
    id: "evt_test",
    document_id: "doc_test",
    signer_id: null,
    event_type: "document.created",
    actor_name: "Alex",
    actor_email: null,
    ip_address: "1.2.3.4",
    user_agent: "test",
    details: { a_key: 2, nested: { a: false, b: true }, z_key: 1 },
    prev_hash: null,
    created_at: "2026-12-02T00:00:00.000Z",
  });
  assert.equal(h1, h2, "Audit event hash must be invariant to JSONB key ordering");

  console.log("9. Testing placed_fields mode with raw uploaded PDF via REST API...");
  const blankPdf = await PDFDocument.create();
  blankPdf.addPage([612, 792]);
  const blankPdfBase64 = Buffer.from(await blankPdf.save()).toString("base64");

  const restCreateRes = await docsRoute.POST(
    new Request("https://firma.example.com/api/v1/documents", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_API_KEY}`,
      },
      body: JSON.stringify({
        title: "Equipment Release Form",
        pdf_base64: blankPdfBase64,
        signers: [{ name: "Carol Ops", email: "carol@example.com" }],
        fields: [
          {
            signer_email: "carol@example.com",
            type: "signature",
            label: "Signature",
            page: 1,
            x: 0.1,
            y: 0.7,
            width: 0.35,
            height: 0.08,
          },
          {
            signer_email: "carol@example.com",
            type: "text",
            label: "Asset Tag",
            page: 1,
            x: 0.1,
            y: 0.55,
            width: 0.3,
            height: 0.05,
          },
        ],
      }),
    })
  );
  assert.equal(restCreateRes.status, 201);
  const placedDoc = await restCreateRes.json();
  assert.equal(placedDoc.signing_mode, "placed_fields");
  const carolToken = placedDoc.signers[0].signing_url.split("/s/")[1];
  const textFieldId = placedDoc.fields.find((f: { type: string }) => f.type === "text").id;

  const carolSignRes = await signCompleteRoute.POST(
    new Request(`https://firma.example.com/api/sign/${carolToken}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        esign_consent: true,
        signed_name: "Carol Ops",
        signature_type: "draw",
        signature_png_base64: SAMPLE_PNG_BASE64,
        field_values: { [textFieldId]: { value: "MBP-2026-0042" } },
      }),
    }),
    { params: Promise.resolve({ token: carolToken }) }
  );
  assert.equal(carolSignRes.status, 200);
  const carolResult = (await carolSignRes.json()) as { document_completed: boolean };
  assert.equal(carolResult.document_completed, true);

  console.log("10. Testing decline flow...");
  const declineDocRes = await docsRoute.POST(
    new Request("https://firma.example.com/api/v1/documents", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_API_KEY}`,
      },
      body: JSON.stringify({
        title: "Draft Proposal",
        markdown: "# Draft Proposal\n\nPlease review.",
        signers: [{ name: "Dave Reviewer", email: "dave@example.com" }],
      }),
    })
  );
  const declineDoc = await declineDocRes.json();
  const daveToken = declineDoc.signers[0].signing_url.split("/s/")[1];
  const declineRes = await signDeclineRoute.POST(
    new Request(`https://firma.example.com/api/sign/${daveToken}/decline`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Pricing section needs adjustment" }),
    }),
    { params: Promise.resolve({ token: daveToken }) }
  );
  assert.equal(declineRes.status, 200);
  const declineJson = (await declineRes.json()) as { status: string };
  assert.equal(declineJson.status, "declined");

  console.log("11. Testing Admin cookie login & DB-backed settings...");
  const badLogin = await adminLoginRoute.POST(
    new Request("https://firma.example.com/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: "wrong-key" }),
    })
  );
  assert.equal(badLogin.status, 401);

  const goodLogin = await adminLoginRoute.POST(
    new Request("https://firma.example.com/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: TEST_API_KEY }),
    })
  );
  assert.equal(goodLogin.status, 200);
  const setCookie = goodLogin.headers.get("set-cookie") || "";
  assert.ok(setCookie.includes("firma_admin_session="));
  const cookiePair = setCookie.split(";")[0];

  const patchSettings = await settingsRoute.PATCH(
    new Request("https://firma.example.com/api/v1/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookiePair },
      body: JSON.stringify({ org_name: "Acme LLC", owner_email: "owner@example.com" }),
    })
  );
  assert.equal(patchSettings.status, 200);
  const savedSettings = (await patchSettings.json()) as {
    org_name: string;
    owner_email: string;
  };
  assert.equal(savedSettings.org_name, "Acme LLC");
  assert.equal(savedSettings.owner_email, "owner@example.com");

  // Verify /mcp still rejects session cookies (Bearer-only)
  const mcpCookieAttempt = await mcpRoute.POST(
    new Request("https://firma.example.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookiePair },
      body: JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/list" }),
    })
  );
  assert.equal(mcpCookieAttempt.status, 401, "/mcp must require Bearer token, not cookie");

  console.log("12. Testing stateless /api/demo endpoints (disabled by default, working when enabled)...");
  const demoPdfRoute = await import("../src/app/api/demo/pdf/route");
  const demoSignRoute = await import("../src/app/api/demo/sign/route");

  delete process.env.FIRMA_DEMO_MODE;
  const disabledDemoRes = await demoPdfRoute.GET();
  assert.equal(disabledDemoRes.status, 404, "Demo PDF should return 404 when FIRMA_DEMO_MODE is unset");

  process.env.FIRMA_DEMO_MODE = "true";
  const demoPdfRes = await demoPdfRoute.GET();
  assert.equal(demoPdfRes.status, 200);
  assert.equal(demoPdfRes.headers.get("content-type"), "application/pdf");

  const demoSignRes = await demoSignRoute.POST(
    new Request("https://firma-open.com/api/demo/sign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        esign_consent: true,
        signed_name: "Jane Doe",
        signed_title: "CTO, Example Corp",
        signature_type: "draw",
        signature_png_base64: SAMPLE_PNG_BASE64,
      }),
    })
  );
  assert.equal(demoSignRes.status, 200);
  const demoSignJson = (await demoSignRes.json()) as {
    pdf_base64: string;
    verification_record: {
      verified: boolean;
      audit_chain: { valid: boolean; count: number };
      document: { signed_pdf_sha256: string };
    };
  };
  assert.equal(demoSignJson.verification_record.verified, true);
  assert.equal(demoSignJson.verification_record.audit_chain.valid, true);
  const demoSignedBytes = Buffer.from(demoSignJson.pdf_base64, "base64");
  assert.equal(
    crypto.createHash("sha256").update(demoSignedBytes).digest("hex"),
    demoSignJson.verification_record.document.signed_pdf_sha256
  );
  const demoSignedPdf = await PDFDocument.load(demoSignedBytes);
  assert.ok(demoSignedPdf.getPageCount() >= 3, "Demo signed PDF should have >= 3 pages");

  console.log("13. Testing /api/verify clean 404s for demo/sandbox IDs and stateless Vercel mode...");
  const prevVercel = process.env.VERCEL;
  process.env.VERCEL = "1";
  const demoVerifyRes = await verifyRoute.GET(
    new Request("https://firma-open.com/api/verify?id=doc_demo_1234567890ab")
  );
  assert.equal(demoVerifyRes.status, 404, "Demo ID lookup should return 404, not 500");
  const demoVerifyJson = (await demoVerifyRes.json()) as {
    verified: boolean;
    demo_ephemeral?: boolean;
    message?: string;
  };
  assert.equal(demoVerifyJson.verified, false);
  assert.equal(demoVerifyJson.demo_ephemeral, true);
  assert.ok(demoVerifyJson.message && demoVerifyJson.message.length > 10);

  const statelessVerifyRes = await verifyRoute.GET(
    new Request("https://firma-open.com/api/verify?id=doc_nonexistent")
  );
  assert.equal(statelessVerifyRes.status, 404, "Stateless demo host should return 404, not 500");
  if (prevVercel === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = prevVercel;

  console.log("14. Testing Public MCP Sandbox (disabled when FIRMA_DEMO_MODE unset, full flow when enabled)...");
  const { resetSandboxStoreForTests } = await import("../src/lib/sandbox");
  const signPdfRoute = await import("../src/app/api/sign/[token]/pdf/route");

  const sandboxMcpCall = async (body: unknown, key = "firma_demo_sandbox") => {
    const req = new Request("https://firma-open.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
    });
    return mcpRoute.POST(req);
  };

  delete process.env.FIRMA_DEMO_MODE;
  const sandboxDisabledRes = await sandboxMcpCall({
    jsonrpc: "2.0",
    id: 100,
    method: "tools/list",
  });
  assert.equal(
    sandboxDisabledRes.status,
    401,
    "Sandbox key must be rejected with 401 when FIRMA_DEMO_MODE is unset"
  );

  process.env.FIRMA_DEMO_MODE = "true";
  resetSandboxStoreForTests();

  const mcpInfoRes = await mcpRoute.GET(new Request("https://firma-open.com/mcp"));
  const mcpInfoJson = (await mcpInfoRes.json()) as {
    sandbox?: { enabled: boolean; api_key: string; ttl_minutes: number };
  };
  assert.equal(mcpInfoJson.sandbox?.enabled, true);
  assert.equal(mcpInfoJson.sandbox?.api_key, "firma_demo_sandbox");
  assert.equal(mcpInfoJson.sandbox?.ttl_minutes, 60);

  // SSRF guard: pdf_url rejected in sandbox
  const ssrfAttempt = await sandboxMcpCall({
    jsonrpc: "2.0",
    id: 101,
    method: "tools/call",
    params: {
      name: "create_document",
      arguments: {
        title: "SSRF Test",
        pdf_url: "http://169.254.169.254/latest/meta-data/",
        signers: [{ name: "Test", email: "test@example.com" }],
      },
    },
  });
  const ssrfPayload = (await ssrfAttempt.json()) as { result: { isError?: boolean } };
  assert.equal(ssrfPayload.result.isError, true, "Sandbox must reject pdf_url");

  // Create sandbox document with caller tag _alice
  const sbxCreateRes = await sandboxMcpCall(
    {
      jsonrpc: "2.0",
      id: 102,
      method: "tools/call",
      params: {
        name: "create_document",
        arguments: {
          title: "Sandbox Mutual NDA",
          markdown: "# Sandbox NDA\n\nConfidential terms for testing MCP orchestration.",
          sender_name: "Sandbox Corp",
          signers: [{ name: "Sam Signer", email: "sam@example.com", role: "Partner" }],
        },
      },
    },
    "firma_demo_sandbox_alice"
  );
  assert.equal(sbxCreateRes.status, 200);
  const sbxCreatePayload = (await sbxCreateRes.json()) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  assert.ok(!sbxCreatePayload.result.isError, sbxCreatePayload.result.content[0]?.text);
  const sbxDoc = JSON.parse(sbxCreatePayload.result.content[0].text);
  assert.equal(sbxDoc.sandbox, true);
  assert.ok(sbxDoc.id.startsWith("doc_sbx_"));
  assert.ok(sbxDoc.expires_at, "Sandbox document must have 1-hour expires_at");
  const sbxToken = sbxDoc.signers[0].signing_url.split("/s/")[1];
  assert.ok(sbxToken.startsWith("sbx_"));

  // Caller isolation: _bob's list_documents must NOT see _alice's document
  const bobListRes = await sandboxMcpCall(
    {
      jsonrpc: "2.0",
      id: 103,
      method: "tools/call",
      params: { name: "list_documents", arguments: {} },
    },
    "firma_demo_sandbox_bob"
  );
  const bobListPayload = (await bobListRes.json()) as {
    result: { content: Array<{ text: string }> };
  };
  const bobList = JSON.parse(bobListPayload.result.content[0].text);
  assert.equal(bobList.total, 0, "Different sandbox callers must not see each other's documents");

  // Cold-start simulation: wipe in-memory sandbox store completely and verify token still works!
  resetSandboxStoreForTests();
  const sbxSessionRes = await signSessionRoute.GET(
    new Request(`https://firma-open.com/api/sign/${encodeURIComponent(sbxToken)}`),
    { params: Promise.resolve({ token: sbxToken }) }
  );
  assert.equal(sbxSessionRes.status, 200, "Stateless sandbox token must survive cold starts");
  const sbxSession = (await sbxSessionRes.json()) as {
    sandbox?: boolean;
    document: { id: string; original_pdf_sha256: string };
  };
  assert.equal(sbxSession.sandbox, true);
  assert.equal(sbxSession.document.id, sbxDoc.id);
  assert.equal(
    sbxSession.document.original_pdf_sha256,
    sbxDoc.original_pdf_sha256,
    "Reconstructed sandbox PDF must produce byte-identical original_pdf_sha256"
  );

  const sbxOriginalPdfRes = await signPdfRoute.GET(
    new Request(`https://firma-open.com/api/sign/${encodeURIComponent(sbxToken)}/pdf`),
    { params: Promise.resolve({ token: sbxToken }) }
  );
  assert.equal(sbxOriginalPdfRes.status, 200);
  assert.equal(sbxOriginalPdfRes.headers.get("content-type"), "application/pdf");

  const sbxCompleteRes = await signCompleteRoute.POST(
    new Request(`https://firma-open.com/api/sign/${encodeURIComponent(sbxToken)}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        esign_consent: true,
        signed_name: "Sam Signer",
        signed_title: "Partner",
        signature_type: "type",
        signature_typed_text: "Sam Signer",
        signature_font: "dancing",
        signature_png_base64: SAMPLE_PNG_BASE64,
      }),
    }),
    { params: Promise.resolve({ token: sbxToken }) }
  );
  assert.equal(sbxCompleteRes.status, 200);
  const sbxCompleteJson = (await sbxCompleteRes.json()) as {
    sandbox: boolean;
    document_completed: boolean;
    signed_pdf_sha256: string;
    pdf_base64: string;
    verification_record: { verified: boolean; sandbox: boolean };
  };
  assert.equal(sbxCompleteJson.sandbox, true);
  assert.equal(sbxCompleteJson.document_completed, true);
  assert.equal(sbxCompleteJson.verification_record.verified, true);
  assert.equal(sbxCompleteJson.verification_record.sandbox, true);

  const sbxVerifyRes = await verifyRoute.GET(
    new Request(`https://firma-open.com/api/verify?sha256=${sbxCompleteJson.signed_pdf_sha256}`)
  );
  assert.equal(sbxVerifyRes.status, 200);
  const sbxVerifyJson = (await sbxVerifyRes.json()) as { verified: boolean; sandbox?: boolean };
  assert.equal(sbxVerifyJson.verified, true);
  assert.equal(sbxVerifyJson.sandbox, true);

  const sbxGetPdfRes = await sandboxMcpCall(
    {
      jsonrpc: "2.0",
      id: 104,
      method: "tools/call",
      params: { name: "get_signed_pdf", arguments: { document_id: sbxDoc.id } },
    },
    "firma_demo_sandbox_alice"
  );
  const sbxGetPdfPayload = (await sbxGetPdfRes.json()) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  assert.ok(!sbxGetPdfPayload.result.isError);
  const sbxGetPdf = JSON.parse(sbxGetPdfPayload.result.content[0].text);
  assert.equal(sbxGetPdf.signed_pdf_sha256, sbxCompleteJson.signed_pdf_sha256);

  resetSandboxStoreForTests();

  console.log("15. Testing stateless Vercel demo returns clean 404s (never 500) on invalid /api/sign/* & /api/admin/login...");
  process.env.VERCEL = "1";
  process.env.FIRMA_DEMO_MODE = "true";
  const invSignSession = await signSessionRoute.GET(
    new Request("https://firma-open.com/api/sign/invalid_token_xyz"),
    { params: Promise.resolve({ token: "invalid_token_xyz" }) }
  );
  assert.equal(invSignSession.status, 404, "Invalid token on stateless demo must return 404");

  const invSignPdf = await signPdfRoute.GET(
    new Request("https://firma-open.com/api/sign/invalid_token_xyz/pdf"),
    { params: Promise.resolve({ token: "invalid_token_xyz" }) }
  );
  assert.equal(invSignPdf.status, 404, "Invalid token PDF on stateless demo must return 404");

  const invSignComplete = await signCompleteRoute.POST(
    new Request("https://firma-open.com/api/sign/invalid_token_xyz/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ esign_consent: true }),
    }),
    { params: Promise.resolve({ token: "invalid_token_xyz" }) }
  );
  assert.equal(invSignComplete.status, 404);

  const invSignDecline = await signDeclineRoute.POST(
    new Request("https://firma-open.com/api/sign/invalid_token_xyz/decline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "nope" }),
    }),
    { params: Promise.resolve({ token: "invalid_token_xyz" }) }
  );
  assert.equal(invSignDecline.status, 404);

  const demoAdminLogin = await adminLoginRoute.POST(
    new Request("https://firma-open.com/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: TEST_API_KEY }),
    })
  );
  assert.equal(demoAdminLogin.status, 404, "Admin login must return 404 on stateless demo");

  if (prevVercel === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = prevVercel;
  delete process.env.FIRMA_DEMO_MODE;

  console.log("16. Testing SSRF guards on pdf_url & webhook_url + CRLF sanitization + API validation...");
  const { sanitizeWinAnsi } = await import("../src/lib/pdf/text");
  assert.equal(
    sanitizeWinAnsi("Clause 1\r\nClause 2\r\n\ufeffSoft\u00adHyphen"),
    "Clause 1\nClause 2\nSoftHyphen",
    "CRLF, BOM, and soft hyphens must not turn into ?"
  );

  for (const badUrl of [
    "http://169.254.169.254/latest/meta-data/",
    "http://127.0.0.1:8080/internal.pdf",
    "http://localhost:3000/secret.pdf",
    "http://[::1]/secret.pdf",
    "http://10.0.0.5/internal.pdf",
  ]) {
    const ssrfDocRes = await docsRoute.POST(
      new Request("https://firma.example.com/api/v1/documents", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_API_KEY}`,
        },
        body: JSON.stringify({
          title: "SSRF Probe",
          pdf_url: badUrl,
          signers: [{ name: "Test", email: "test@example.com" }],
        }),
      })
    );
    assert.equal(ssrfDocRes.status, 400, `Expected SSRF block for pdf_url=${badUrl}`);
  }

  const ssrfWebhookRes = await settingsRoute.PATCH(
    new Request("https://firma.example.com/api/v1/settings", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_API_KEY}`,
      },
      body: JSON.stringify({ webhook_url: "http://169.254.169.254/hook" }),
    })
  );
  assert.equal(ssrfWebhookRes.status, 400, "Private/metadata webhook_url must be rejected");

  const badStatusList = await docsRoute.GET(
    new Request("https://firma.example.com/api/v1/documents?status=bogus", {
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    })
  );
  assert.equal(badStatusList.status, 400, "Invalid status filter should return 400");

  const weirdPaginationList = await docsRoute.GET(
    new Request("https://firma.example.com/api/v1/documents?limit=abc&offset=-5", {
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    })
  );
  assert.equal(weirdPaginationList.status, 200, "Non-numeric limit/offset should safely default");

  console.log("17. Testing admin login brute-force rate limit...");
  for (let i = 0; i < 10; i++) {
    const failRes = await adminLoginRoute.POST(
      new Request("https://firma.example.com/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.99" },
        body: JSON.stringify({ api_key: "wrong" }),
      })
    );
    assert.equal(failRes.status, 401);
  }
  const lockedRes = await adminLoginRoute.POST(
    new Request("https://firma.example.com/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.99" },
      body: JSON.stringify({ api_key: TEST_API_KEY }),
    })
  );
  assert.equal(lockedRes.status, 429, "11th attempt after 10 failures must be rate-limited (429)");

  // Cleanup test dir
  await fs.rm(path.resolve(process.cwd(), TEST_DATA_DIR), { recursive: true, force: true });
  console.log("\nALL E2E TESTS PASSED!");
}

main().catch((err) => {
  console.error("E2E test failed:", err);
  process.exit(1);
});
