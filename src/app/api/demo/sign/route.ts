import { getConfig } from "@/lib/config";
import {
  computeAuditEventHash,
  extractClientInfo,
  generateId,
  requestOrigin,
  sha256Hex,
} from "@/lib/crypto";
import {
  DEMO_DOCUMENT_TITLE,
  DEMO_SENDER_EMAIL,
  DEMO_SENDER_NAME,
  getDemoOriginalPdf,
} from "@/lib/demo";
import { finalizeSignedPdf, verifyAuditChain } from "@/lib/pdf/signer";
import {
  ESIGN_CONSENT_VERSION,
  type AuditEventRecord,
  type AuditEventType,
  type DocumentRecord,
  type SignerRecord,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SIGNATURE_BYTES = 250 * 1024;

interface DemoSignPayload {
  esign_consent?: boolean;
  signed_name?: string;
  signed_email?: string;
  signed_title?: string;
  signature_type?: "draw" | "type";
  signature_typed_text?: string;
  signature_font?: string;
  signature_png_base64?: string;
}

export async function POST(request: Request) {
  if (!getConfig().demoMode) {
    return Response.json({ error: "Demo mode is disabled." }, { status: 404 });
  }

  let body: DemoSignPayload;
  try {
    body = (await request.json()) as DemoSignPayload;
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (!body.esign_consent) {
    return Response.json(
      { error: "ESIGN electronic signature consent is required." },
      { status: 400 }
    );
  }

  const signedName = (body.signed_name || "").trim().slice(0, 120);
  if (!signedName) {
    return Response.json({ error: "Signer full name is required." }, { status: 400 });
  }

  const signedEmail = (body.signed_email || "signer@example.com").trim().slice(0, 160);
  const signedTitle = (body.signed_title || "").trim().slice(0, 120) || null;
  const sigType = body.signature_type === "type" ? "type" : "draw";

  const rawPng = (body.signature_png_base64 || "").replace(/^data:image\/png;base64,/, "").trim();
  if (!rawPng) {
    return Response.json({ error: "Signature image is required." }, { status: 400 });
  }

  const sigBuffer = Buffer.from(rawPng, "base64");
  if (sigBuffer.length === 0 || sigBuffer.length > MAX_SIGNATURE_BYTES) {
    return Response.json(
      { error: "Signature PNG is empty or exceeds maximum size." },
      { status: 400 }
    );
  }

  // Validate PNG magic header
  if (
    sigBuffer.length < 8 ||
    sigBuffer[0] !== 0x89 ||
    sigBuffer[1] !== 0x50 ||
    sigBuffer[2] !== 0x4e ||
    sigBuffer[3] !== 0x47
  ) {
    return Response.json({ error: "Invalid PNG signature data." }, { status: 400 });
  }

  const { pdfBytes: originalPdfBytes, pageCount, sha256: originalSha } =
    await getDemoOriginalPdf();
  const { ip, userAgent } = extractClientInfo(request);
  const origin = requestOrigin(request);

  const nowMs = Date.now();
  const createdAt = new Date(nowMs - 45_000).toISOString();
  const viewedAt = new Date(nowMs - 15_000).toISOString();
  const signedAt = new Date(nowMs).toISOString();

  const documentId = `doc_demo_${generateId("doc").slice(4, 16)}`;
  const signerId = `sgn_demo_${generateId("sgn").slice(4, 12)}`;

  const document: DocumentRecord = {
    id: documentId,
    title: DEMO_DOCUMENT_TITLE,
    description: "Stateless interactive demo — no data is persisted on any server.",
    source_type: "markdown",
    status: "completed",
    signing_mode: "signature_block",
    sequential_signing: false,
    original_pdf_key: "demo/original.pdf",
    original_pdf_sha256: originalSha,
    original_pdf_bytes: originalPdfBytes.length,
    page_count: pageCount,
    signed_pdf_key: "demo/signed.pdf",
    signed_pdf_sha256: null,
    sender_name: DEMO_SENDER_NAME,
    sender_email: DEMO_SENDER_EMAIL,
    webhook_url: null,
    metadata: { demo: true },
    expires_at: null,
    created_at: createdAt,
    updated_at: signedAt,
    completed_at: signedAt,
    voided_at: null,
    void_reason: null,
  };

  const signer: SignerRecord = {
    id: signerId,
    document_id: documentId,
    name: signedName,
    email: signedEmail,
    role: signedTitle || "Counterparty",
    signing_order: 1,
    token: "demo",
    status: "signed",
    esign_consent_accepted_at: signedAt,
    esign_consent_version: ESIGN_CONSENT_VERSION,
    signature_type: sigType,
    signature_typed_text: body.signature_typed_text?.slice(0, 120) || null,
    signature_font: body.signature_font?.slice(0, 40) || null,
    signature_image_key: "demo/signature.png",
    signed_name: signedName,
    signed_title: signedTitle,
    signed_at: signedAt,
    signed_ip: ip || "127.0.0.1",
    signed_user_agent: userAgent || "Browser",
    viewed_at: viewedAt,
    declined_at: null,
    decline_reason: null,
    created_at: createdAt,
  };

  const auditEvents: AuditEventRecord[] = [];
  let prevHash: string | null = null;
  const pushAudit = (params: {
    event_type: AuditEventType;
    signer_id: string | null;
    actor_name: string | null;
    actor_email: string | null;
    created_at: string;
    details: Record<string, unknown>;
  }) => {
    const id = generateId("evt");
    const event_hash = computeAuditEventHash({
      id,
      document_id: documentId,
      signer_id: params.signer_id,
      event_type: params.event_type,
      actor_name: params.actor_name,
      actor_email: params.actor_email,
      ip_address: ip || "127.0.0.1",
      user_agent: userAgent || "Browser",
      details: params.details,
      prev_hash: prevHash,
      created_at: params.created_at,
    });
    auditEvents.push({
      id,
      document_id: documentId,
      signer_id: params.signer_id,
      event_type: params.event_type,
      actor_name: params.actor_name,
      actor_email: params.actor_email,
      ip_address: ip || "127.0.0.1",
      user_agent: userAgent || "Browser",
      details: params.details,
      prev_hash: prevHash,
      event_hash,
      created_at: params.created_at,
    });
    prevHash = event_hash;
  };

  pushAudit({
    event_type: "document.created",
    signer_id: null,
    actor_name: DEMO_SENDER_NAME,
    actor_email: DEMO_SENDER_EMAIL,
    created_at: createdAt,
    details: { source_type: "markdown", original_pdf_sha256: originalSha, demo: true },
  });
  pushAudit({
    event_type: "signer.viewed",
    signer_id: signerId,
    actor_name: signedName,
    actor_email: signedEmail,
    created_at: viewedAt,
    details: { demo: true },
  });
  pushAudit({
    event_type: "signer.esign_consented",
    signer_id: signerId,
    actor_name: signedName,
    actor_email: signedEmail,
    created_at: signedAt,
    details: { version: ESIGN_CONSENT_VERSION },
  });
  pushAudit({
    event_type: "signer.signed",
    signer_id: signerId,
    actor_name: signedName,
    actor_email: signedEmail,
    created_at: signedAt,
    details: { signature_type: sigType },
  });
  pushAudit({
    event_type: "document.completed",
    signer_id: null,
    actor_name: "Firma System",
    actor_email: null,
    created_at: signedAt,
    details: { total_signers: 1, demo: true },
  });

  const signedPdfBytes = await finalizeSignedPdf({
    originalPdfBytes,
    document,
    signers: [signer],
    fields: [],
    auditEvents,
    signatureImagesBySignerId: { [signerId]: sigBuffer },
    requestOrigin: origin,
  });

  const signedSha = sha256Hex(signedPdfBytes);
  document.signed_pdf_sha256 = signedSha;

  const auditChain = verifyAuditChain(auditEvents);

  return Response.json({
    filename: "firma-demo-mutual-nda-signed.pdf",
    pdf_base64: Buffer.from(signedPdfBytes).toString("base64"),
    verification_record: {
      verified: auditChain.valid,
      matched_by: "signed_pdf_sha256",
      hash_matches_signed_pdf: true,
      demo: true,
      audit_chain: {
        valid: auditChain.valid,
        count: auditChain.count,
      },
      document: {
        id: document.id,
        title: document.title,
        status: document.status,
        sender_name: document.sender_name,
        page_count: document.page_count,
        original_pdf_sha256: document.original_pdf_sha256,
        signed_pdf_sha256: signedSha,
        created_at: document.created_at,
        completed_at: document.completed_at,
        signers: [
          {
            name: signer.signed_name || signer.name,
            role: signer.role,
            status: signer.status,
            signed_at: signer.signed_at,
            esign_consent_version: signer.esign_consent_version,
            esign_consent_accepted_at: signer.esign_consent_accepted_at,
          },
        ],
        audit_events: auditEvents.map((e) => ({
          id: e.id,
          event_type: e.event_type,
          actor_name: e.actor_name,
          created_at: e.created_at,
          event_hash: e.event_hash,
        })),
      },
    },
  });
}
