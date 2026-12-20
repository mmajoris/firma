import { z } from "zod";
import { getConfig, signingUrlForToken, verifyUrlForDocument } from "./config";
import { generateId, generateSigningToken, sha256Hex } from "./crypto";
import { getDb } from "./db";
import { assertSafeOutboundUrl, fetchSafePdf } from "./net";
import {
  dispatchWebhook,
  sendCompletedDocumentEmail,
  sendDeclinedDocumentEmail,
  sendSigningInviteEmail,
} from "./notifications";
import { finalizeSignedPdf, inspectPdf, verifyAuditChain } from "./pdf/signer";
import { typesetDocumentToPdf } from "./pdf/typesetter";
import { readBlob, saveBlob } from "./storage";
import {
  ESIGN_CONSENT_VERSION,
  type DocumentRecord,
  type DocumentStatus,
  type DocumentWithDetails,
  type FieldRecord,
  type SignerRecord,
} from "./types";

export const createSignerInputSchema = z.object({
  name: z.string().min(1).max(200),
  email: z.string().email().max(320),
  role: z.string().max(120).optional(),
  signing_order: z.number().int().min(1).max(100).optional(),
});

export const createFieldInputSchema = z.object({
  signer_email: z.string().email().optional(),
  signer_index: z.number().int().min(0).optional(),
  type: z.enum(["signature", "initials", "date", "text", "checkbox"]),
  label: z.string().max(120).optional(),
  required: z.boolean().optional(),
  page: z.number().int().min(1),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().gt(0).max(1),
  height: z.number().gt(0).max(1),
});

export const createDocumentInputSchema = z
  .object({
    title: z.string().trim().min(1).max(240),
    description: z.string().max(2000).optional(),
    pdf_base64: z.string().min(20).optional(),
    pdf_url: z.string().url().optional(),
    markdown: z.string().trim().min(1).optional(),
    html: z.string().trim().min(1).optional(),
    signers: z.array(createSignerInputSchema).min(1).max(25),
    fields: z.array(createFieldInputSchema).optional(),
    sequential_signing: z.boolean().optional(),
    sender_name: z.string().trim().min(1).max(200).optional(),
    sender_email: z.string().email().optional(),
    webhook_url: z.string().url().optional(),
    expires_in_days: z.number().min(1).max(365).optional(),
    send_email: z.boolean().optional(),
    metadata: z.record(z.unknown()).optional(),
  })
  .refine(
    (d) =>
      [d.pdf_base64, d.pdf_url, d.markdown, d.html].filter(Boolean).length === 1,
    {
      message:
        "Provide exactly one document source: pdf_base64, pdf_url, markdown, or html.",
    }
  );

export type CreateDocumentInput = z.infer<typeof createDocumentInputSchema>;

export interface RequestContext {
  ip?: string | null;
  userAgent?: string | null;
  origin?: string;
}

export function formatDocumentSummary(
  details: DocumentWithDetails,
  origin?: string
) {
  const { document, signers, fields, audit_events } = details;
  const base = (origin || getConfig().baseUrl).replace(/\/+$/, "");
  const auditChain = verifyAuditChain(audit_events);

  return {
    id: document.id,
    title: document.title,
    description: document.description,
    status: document.status,
    source_type: document.source_type,
    signing_mode: document.signing_mode,
    sequential_signing: document.sequential_signing,
    page_count: document.page_count,
    sender_name: document.sender_name,
    sender_email: document.sender_email,
    original_pdf_sha256: document.original_pdf_sha256,
    signed_pdf_sha256: document.signed_pdf_sha256,
    verify_url: verifyUrlForDocument(document.id, origin),
    download_original_url: `${base}/api/v1/documents/${document.id}/pdf?type=original`,
    download_signed_url: document.signed_pdf_key
      ? `${base}/api/v1/documents/${document.id}/pdf`
      : null,
    metadata: document.metadata,
    expires_at: document.expires_at,
    created_at: document.created_at,
    updated_at: document.updated_at,
    completed_at: document.completed_at,
    voided_at: document.voided_at,
    void_reason: document.void_reason,
    audit_chain: auditChain,
    signers: signers.map((s) => ({
      id: s.id,
      name: s.name,
      email: s.email,
      role: s.role,
      signing_order: s.signing_order,
      status: s.status,
      signing_url: signingUrlForToken(s.token, origin),
      viewed_at: s.viewed_at,
      signed_at: s.signed_at,
      signed_name: s.signed_name,
      signed_title: s.signed_title,
      signed_ip: s.signed_ip,
      esign_consent_accepted_at: s.esign_consent_accepted_at,
      declined_at: s.declined_at,
      decline_reason: s.decline_reason,
    })),
    fields,
    audit_events,
  };
}

export const updateSettingsSchema = z.object({
  org_name: z.string().max(200).nullable().optional(),
  owner_email: z
    .union([z.string().email().max(320), z.literal(""), z.null()])
    .optional(),
  webhook_url: z
    .union([z.string().url().max(1000), z.literal(""), z.null()])
    .optional(),
});

export async function getEffectiveSettings() {
  const cfg = getConfig();
  const db = getDb();
  const saved = await db.getSettings();

  return {
    org_name: saved.org_name || cfg.orgName,
    owner_email: saved.owner_email || cfg.ownerEmail || null,
    webhook_url: saved.webhook_url || cfg.webhookUrl || null,
    updated_at: saved.updated_at,
    // Expose raw overrides & env defaults so the Settings UI can display clearly
    saved_overrides: saved,
    env_defaults: {
      org_name: cfg.orgName,
      owner_email: cfg.ownerEmail || null,
      webhook_url: cfg.webhookUrl || null,
      from_email: cfg.fromEmail,
      email_configured: Boolean(cfg.resendApiKey),
      database: cfg.databaseUrl ? "postgres" : "local",
      storage: cfg.storageDriver,
      ephemeral_storage_warning: cfg.ephemeralStorageWarning,
      base_url: cfg.baseUrl,
    },
  };
}

export async function updateEffectiveSettings(
  rawInput: z.infer<typeof updateSettingsSchema>
) {
  const input = updateSettingsSchema.parse(rawInput);
  const db = getDb();
  const normalize = (val: string | null | undefined): string | null | undefined => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed ? trimmed : null;
  };
  const normalizedWebhook = normalize(input.webhook_url);
  if (normalizedWebhook) {
    await assertSafeOutboundUrl(normalizedWebhook);
  }
  await db.updateSettings({
    org_name: normalize(input.org_name),
    owner_email: normalize(input.owner_email)?.toLowerCase() ?? (input.owner_email === undefined ? undefined : null),
    webhook_url: normalizedWebhook,
  });
  return getEffectiveSettings();
}

export async function createDocument(
  rawInput: CreateDocumentInput,
  ctx: RequestContext = {}
) {
  const input = createDocumentInputSchema.parse(rawInput);
  if (input.webhook_url) {
    await assertSafeOutboundUrl(input.webhook_url);
  }
  const cfg = getConfig();
  const db = getDb();
  const settings = await getEffectiveSettings();

  const docId = generateId("doc");
  const now = new Date().toISOString();
  const senderName = input.sender_name || settings.org_name;

  // 1. Produce or load PDF bytes
  const MAX_PDF_BYTES = 15 * 1024 * 1024;
  let pdfBytes: Uint8Array;
  let pageCount: number;
  let sourceType: DocumentRecord["source_type"];

  if (input.pdf_base64) {
    sourceType = "pdf";
    const cleaned = input.pdf_base64.replace(/^data:application\/pdf;base64,/, "").trim();
    pdfBytes = Buffer.from(cleaned, "base64");
    if (pdfBytes.byteLength === 0 || pdfBytes.byteLength > MAX_PDF_BYTES) {
      throw new Error("PDF base64 payload is empty or exceeds the 15 MB limit.");
    }
    const info = await inspectPdf(pdfBytes);
    pageCount = info.pageCount;
  } else if (input.pdf_url) {
    sourceType = "pdf";
    pdfBytes = await fetchSafePdf(input.pdf_url, { maxBytes: MAX_PDF_BYTES, timeoutMs: 12_000 });
    const info = await inspectPdf(pdfBytes);
    pageCount = info.pageCount;
  } else if (input.markdown) {
    sourceType = "markdown";
    const rendered = await typesetDocumentToPdf({
      title: input.title,
      content: input.markdown,
      format: "markdown",
      senderName,
      documentId: docId,
      preparedDateIso: now,
    });
    pdfBytes = rendered.pdfBytes;
    pageCount = rendered.pageCount;
  } else {
    sourceType = "html";
    const rendered = await typesetDocumentToPdf({
      title: input.title,
      content: input.html!,
      format: "html",
      senderName,
      documentId: docId,
      preparedDateIso: now,
    });
    pdfBytes = rendered.pdfBytes;
    pageCount = rendered.pageCount;
  }

  const originalSha256 = sha256Hex(pdfBytes);
  const originalPdfKey = await saveBlob(
    `documents/${docId}/original.pdf`,
    pdfBytes,
    "application/pdf"
  );

  // 2. Build signers
  const sequential = Boolean(input.sequential_signing);
  const normalizedSigners = input.signers.map((s, idx) => ({
    ...s,
    signing_order: s.signing_order ?? (sequential ? idx + 1 : 1),
  }));
  const minOrder = Math.min(...normalizedSigners.map((s) => s.signing_order));

  const signerRecords: SignerRecord[] = normalizedSigners.map((s) => ({
    id: generateId("sgn"),
    document_id: docId,
    name: s.name.trim(),
    email: s.email.trim().toLowerCase(),
    role: s.role?.trim() || null,
    signing_order: s.signing_order,
    token: generateSigningToken(),
    status: sequential && s.signing_order > minOrder ? "waiting" : "pending",
    esign_consent_accepted_at: null,
    esign_consent_version: null,
    signature_type: null,
    signature_typed_text: null,
    signature_font: null,
    signature_image_key: null,
    signed_name: null,
    signed_title: null,
    signed_at: null,
    signed_ip: null,
    signed_user_agent: null,
    viewed_at: null,
    declined_at: null,
    decline_reason: null,
    created_at: now,
  }));

  // 3. Build optional placed fields
  const fieldRecords: FieldRecord[] = [];
  if (input.fields && input.fields.length > 0) {
    for (const f of input.fields) {
      if (f.page > pageCount) {
        throw new Error(
          `Field references page ${f.page}, but the PDF only has ${pageCount} page(s).`
        );
      }
      let targetSigner: SignerRecord | undefined;
      if (f.signer_email) {
        targetSigner = signerRecords.find(
          (s) => s.email === f.signer_email!.trim().toLowerCase()
        );
      } else if (f.signer_index !== undefined) {
        targetSigner = signerRecords[f.signer_index];
      } else if (signerRecords.length === 1) {
        targetSigner = signerRecords[0];
      }
      if (!targetSigner) {
        throw new Error(
          "Each field must match a signer via signer_email or signer_index (when multiple signers exist)."
        );
      }
      fieldRecords.push({
        id: generateId("fld"),
        document_id: docId,
        signer_id: targetSigner.id,
        type: f.type,
        label: f.label ?? null,
        required: f.required ?? true,
        page: f.page,
        x: f.x,
        y: f.y,
        width: f.width,
        height: f.height,
        value: null,
        filled_at: null,
      });
    }
  }

  const expiresAt = input.expires_in_days
    ? new Date(Date.now() + input.expires_in_days * 86_400_000).toISOString()
    : null;

  const docRecord: DocumentRecord = {
    id: docId,
    title: input.title.trim(),
    description: input.description?.trim() || null,
    source_type: sourceType,
    status: "pending",
    signing_mode: fieldRecords.length > 0 ? "placed_fields" : "signature_block",
    sequential_signing: sequential,
    original_pdf_key: originalPdfKey,
    original_pdf_sha256: originalSha256,
    original_pdf_bytes: pdfBytes.byteLength,
    page_count: pageCount,
    signed_pdf_key: null,
    signed_pdf_sha256: null,
    sender_name: senderName,
    sender_email: input.sender_email?.trim().toLowerCase() || settings.owner_email || null,
    webhook_url: input.webhook_url || null,
    metadata: input.metadata || {},
    expires_at: expiresAt,
    created_at: now,
    updated_at: now,
    completed_at: null,
    voided_at: null,
    void_reason: null,
  };

  const bundle = await db.createDocumentBundle({
    document: docRecord,
    signers: signerRecords,
    fields: fieldRecords,
    initialEvent: {
      id: generateId("evt"),
      document_id: docId,
      signer_id: null,
      event_type: "document.created",
      actor_name: senderName,
      actor_email: docRecord.sender_email,
      ip_address: ctx.ip ?? null,
      user_agent: ctx.userAgent ?? null,
      details: {
        source_type: sourceType,
        signing_mode: docRecord.signing_mode,
        original_pdf_sha256: originalSha256,
        signer_count: signerRecords.length,
        page_count: pageCount,
      },
      created_at: now,
    },
  });

  // 4. Optional email invitations to active signers
  const shouldEmail = input.send_email ?? Boolean(cfg.resendApiKey);
  const emailResults: Array<{ signer_email: string; sent: boolean; error?: string }> = [];

  if (shouldEmail && cfg.resendApiKey) {
    for (const s of signerRecords.filter((x) => x.status === "pending")) {
      const signingUrl = signingUrlForToken(s.token, ctx.origin);
      const result = await sendSigningInviteEmail({
        toEmail: s.email,
        signerName: s.name,
        senderName,
        documentTitle: docRecord.title,
        description: docRecord.description,
        signingUrl,
        expiresAt: docRecord.expires_at,
      });
      emailResults.push({ signer_email: s.email, sent: result.sent, error: result.error });
      if (result.sent) {
        await db.appendAuditEvent({
          document_id: docId,
          signer_id: s.id,
          event_type: "invite.sent",
          actor_name: senderName,
          actor_email: docRecord.sender_email,
          details: { recipient: s.email, provider: "resend", email_id: result.id },
        });
      }
    }
  }

  const latest = (await db.getDocumentWithDetails(docId)) || bundle;
  return {
    ...formatDocumentSummary(latest, ctx.origin),
    email_deliveries: emailResults,
  };
}

export async function getDocumentSummary(documentId: string, origin?: string) {
  const db = getDb();
  const details = await db.getDocumentWithDetails(documentId);
  if (!details) return null;
  return formatDocumentSummary(details, origin);
}

export async function listDocumentSummaries(
  options: { status?: DocumentStatus; limit?: number; offset?: number } = {},
  origin?: string
) {
  const db = getDb();
  if (db.listDocumentsWithDetails) {
    const { documents, total } = await db.listDocumentsWithDetails(options);
    return {
      total,
      documents: documents.map((details) => formatDocumentSummary(details, origin)),
    };
  }
  const { documents, total } = await db.listDocuments(options);
  const summaries = await Promise.all(
    documents.map(async (doc) => {
      const details = await db.getDocumentWithDetails(doc.id);
      return details ? formatDocumentSummary(details, origin) : null;
    })
  );
  return {
    total,
    documents: summaries.filter((x): x is NonNullable<typeof x> => x !== null),
  };
}

export async function voidDocument(
  documentId: string,
  reason: string,
  ctx: RequestContext = {}
) {
  const db = getDb();
  const details = await db.getDocumentWithDetails(documentId);
  if (!details) throw new Error(`Document not found: ${documentId}`);
  if (details.document.status === "completed") {
    throw new Error("Cannot void a document that has already been completed.");
  }
  if (details.document.status === "voided") {
    return formatDocumentSummary(details, ctx.origin);
  }

  const now = new Date().toISOString();
  await db.updateDocument(documentId, {
    status: "voided",
    voided_at: now,
    void_reason: reason || "Voided by sender",
    updated_at: now,
  });

  await db.appendAuditEvent({
    document_id: documentId,
    event_type: "document.voided",
    actor_name: details.document.sender_name,
    actor_email: details.document.sender_email,
    ip_address: ctx.ip ?? null,
    user_agent: ctx.userAgent ?? null,
    details: { reason: reason || "Voided by sender" },
  });

  const updated = (await db.getDocumentWithDetails(documentId))!;
  const settings = await getEffectiveSettings();
  await dispatchWebhook({
    url: updated.document.webhook_url || settings.webhook_url,
    event: "document.voided",
    payload: {
      document_id: documentId,
      title: updated.document.title,
      reason: updated.document.void_reason,
      voided_at: now,
    },
  });

  return formatDocumentSummary(updated, ctx.origin);
}

export async function sendSignerReminder(
  documentId: string,
  signerEmailOrId: string,
  ctx: RequestContext = {}
) {
  const db = getDb();
  const details = await db.getDocumentWithDetails(documentId);
  if (!details) throw new Error(`Document not found: ${documentId}`);
  if (
    details.document.status === "completed" ||
    details.document.status === "voided" ||
    details.document.status === "declined" ||
    details.document.status === "expired"
  ) {
    throw new Error(`Document is already ${details.document.status}.`);
  }
  if (
    details.document.expires_at &&
    new Date(details.document.expires_at).getTime() < Date.now()
  ) {
    await db.updateDocument(documentId, { status: "expired" });
    throw new Error("Document has expired.");
  }

  const target = details.signers.find(
    (s) =>
      s.id === signerEmailOrId ||
      s.email.toLowerCase() === signerEmailOrId.trim().toLowerCase()
  );
  if (!target) {
    throw new Error(`Signer "${signerEmailOrId}" not found on document ${documentId}.`);
  }
  if (target.status === "signed") {
    throw new Error(`Signer ${target.email} has already signed this document.`);
  }
  if (target.status === "waiting") {
    throw new Error(
      `Signer ${target.email} is waiting for an earlier sequential signer to finish first.`
    );
  }

  const signingUrl = signingUrlForToken(target.token, ctx.origin);
  const emailRes = await sendSigningInviteEmail({
    toEmail: target.email,
    signerName: target.name,
    senderName: details.document.sender_name,
    documentTitle: details.document.title,
    description: details.document.description,
    signingUrl,
    expiresAt: details.document.expires_at,
  });

  if (emailRes.sent) {
    await db.appendAuditEvent({
      document_id: documentId,
      signer_id: target.id,
      event_type: "invite.sent",
      actor_name: details.document.sender_name,
      actor_email: details.document.sender_email,
      ip_address: ctx.ip ?? null,
      user_agent: ctx.userAgent ?? null,
      details: { recipient: target.email, reminder: true, email_id: emailRes.id },
    });
  }

  return {
    document_id: documentId,
    signer_id: target.id,
    signer_email: target.email,
    signing_url: signingUrl,
    email_sent: emailRes.sent,
    email_error: emailRes.error,
  };
}

export async function getSignerSession(
  token: string,
  ctx: RequestContext = {},
  recordView = true
) {
  const db = getDb();
  const found = await db.getSignerByToken(token);
  if (!found) return null;

  let { signer, document } = found;
  const { signers, fields } = found;

  // Check expiration
  const isExpired =
    document.expires_at !== null &&
    new Date(document.expires_at).getTime() < Date.now() &&
    document.status !== "completed" &&
    document.status !== "voided" &&
    document.status !== "declined";

  if (isExpired && document.status !== "expired") {
    document = (await db.updateDocument(document.id, { status: "expired" })) || document;
  }

  // Record first view for active signers
  if (
    recordView &&
    signer.status === "pending" &&
    (document.status === "pending" || document.status === "in_progress")
  ) {
    const now = new Date().toISOString();
    signer =
      (await db.updateSigner(signer.id, {
        status: "viewed",
        viewed_at: signer.viewed_at ?? now,
      })) || signer;

    if (document.status === "pending") {
      document = (await db.updateDocument(document.id, { status: "in_progress" })) || document;
    }

    await db.appendAuditEvent({
      document_id: document.id,
      signer_id: signer.id,
      event_type: "signer.viewed",
      actor_name: signer.name,
      actor_email: signer.email,
      ip_address: ctx.ip ?? null,
      user_agent: ctx.userAgent ?? null,
      details: {},
    });

    const settings = await getEffectiveSettings();
    await dispatchWebhook({
      url: document.webhook_url || settings.webhook_url,
      event: "signer.viewed",
      payload: {
        document_id: document.id,
        title: document.title,
        signer_id: signer.id,
        signer_name: signer.name,
        signer_email: signer.email,
        viewed_at: now,
      },
    });
  }

  const signerFields = fields.filter((f) => f.signer_id === signer.id);

  return {
    document: {
      id: document.id,
      title: document.title,
      description: document.description,
      status: document.status,
      signing_mode: document.signing_mode,
      sequential_signing: document.sequential_signing,
      page_count: document.page_count,
      sender_name: document.sender_name,
      original_pdf_sha256: document.original_pdf_sha256,
      signed_pdf_sha256: document.signed_pdf_sha256,
      expires_at: document.expires_at,
      created_at: document.created_at,
      completed_at: document.completed_at,
      void_reason: document.void_reason,
    },
    signer: {
      id: signer.id,
      name: signer.name,
      email: signer.email,
      role: signer.role,
      signing_order: signer.signing_order,
      status: signer.status,
      signed_at: signer.signed_at,
      signed_name: signer.signed_name,
      signed_title: signer.signed_title,
      declined_at: signer.declined_at,
      decline_reason: signer.decline_reason,
    },
    other_signers: signers.map((s) => ({
      id: s.id,
      name: s.name,
      role: s.role,
      signing_order: s.signing_order,
      status: s.status,
      signed_at: s.signed_at,
      is_current: s.id === signer.id,
    })),
    fields: signerFields,
  };
}

export const submitSignatureSchema = z.object({
  esign_consent: z.literal(true, {
    errorMap: () => ({
      message: "You must accept the Electronic Records & Signatures Disclosure to sign.",
    }),
  }),
  signed_name: z.string().min(1, "Printed legal name is required").max(200),
  signed_title: z.string().max(200).optional(),
  signature_type: z.enum(["draw", "type"]),
  signature_typed_text: z.string().max(200).optional(),
  signature_font: z.string().max(100).optional(),
  signature_png_base64: z.string().min(30, "Signature image is required"),
  field_values: z
    .record(
      z.object({
        value: z.string().nullable().optional(),
        png_base64: z.string().optional(),
      })
    )
    .optional(),
});

export type SubmitSignatureInput = z.infer<typeof submitSignatureSchema>;

const MAX_SIGNATURE_PNG_BYTES = 512 * 1024;

function decodePngDataUrl(dataUrlOrBase64: string): Buffer {
  const cleaned = dataUrlOrBase64.replace(/^data:image\/png;base64,/, "").trim();
  const buf = Buffer.from(cleaned, "base64");
  if (
    buf.length < 24 ||
    buf.length > MAX_SIGNATURE_PNG_BYTES ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    throw new Error("Invalid or oversized PNG signature image (max 512 KB).");
  }
  return buf;
}

export async function submitSignature(
  token: string,
  rawInput: SubmitSignatureInput,
  ctx: RequestContext = {}
) {
  const input = submitSignatureSchema.parse(rawInput);
  const db = getDb();
  const found = await db.getSignerByToken(token);
  if (!found) throw new Error("Invalid signing link.");

  const { signer, document, fields } = found;

  if (document.status === "completed") throw new Error("This document has already been completed.");
  if (document.status === "voided") throw new Error("This document has been voided.");
  if (document.status === "declined") throw new Error("This document has been declined.");
  if (document.status === "expired") throw new Error("This signing link has expired.");
  if (document.expires_at && new Date(document.expires_at).getTime() < Date.now()) {
    await db.updateDocument(document.id, { status: "expired" });
    throw new Error("This signing link has expired.");
  }
  if (signer.status === "signed") throw new Error("You have already signed this document.");
  if (signer.status === "waiting") {
    throw new Error("It is not your turn to sign yet — waiting on an earlier party.");
  }

  const now = new Date().toISOString();

  // Save primary signature PNG
  const sigPng = decodePngDataUrl(input.signature_png_base64);
  const sigImageKey = await saveBlob(
    `documents/${document.id}/signatures/${signer.id}.png`,
    sigPng,
    "image/png"
  );

  // Validate and persist signer fields if placed_fields mode
  const signerFields = fields.filter((f) => f.signer_id === signer.id);
  const fieldUpdates: Array<{ id: string; value: string | null; filled_at: string | null }> = [];

  for (const field of signerFields) {
    const provided = input.field_values?.[field.id];
    if (field.type === "signature") {
      if (provided?.png_base64) {
        const fBuf = decodePngDataUrl(provided.png_base64);
        const fKey = await saveBlob(
          `documents/${document.id}/fields/${field.id}.png`,
          fBuf,
          "image/png"
        );
        fieldUpdates.push({ id: field.id, value: fKey, filled_at: now });
      } else {
        // Default to signer's adopted signature image
        fieldUpdates.push({ id: field.id, value: sigImageKey, filled_at: now });
      }
    } else if (field.type === "initials") {
      if (provided?.png_base64) {
        const fBuf = decodePngDataUrl(provided.png_base64);
        const fKey = await saveBlob(
          `documents/${document.id}/fields/${field.id}.png`,
          fBuf,
          "image/png"
        );
        fieldUpdates.push({ id: field.id, value: fKey, filled_at: now });
      } else {
        const val = provided?.value?.trim();
        if (field.required && !val) {
          throw new Error(`Required initials field "${field.label || field.id}" is missing.`);
        }
        fieldUpdates.push({ id: field.id, value: val || null, filled_at: val ? now : null });
      }
    } else if (field.type === "date") {
      const val =
        provided?.value?.trim() ||
        new Date(now).toLocaleDateString("en-US", {
          year: "numeric",
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        });
      fieldUpdates.push({ id: field.id, value: val, filled_at: now });
    } else if (field.type === "checkbox") {
      const checked = provided?.value === "true" || provided?.value === "checked" || provided?.value === "1";
      if (field.required && !checked) {
        throw new Error(`Required checkbox "${field.label || field.id}" must be checked.`);
      }
      fieldUpdates.push({ id: field.id, value: checked ? "true" : "false", filled_at: now });
    } else {
      const val = provided?.value?.trim() || "";
      if (field.required && !val) {
        throw new Error(`Required field "${field.label || field.id}" is missing.`);
      }
      fieldUpdates.push({ id: field.id, value: val || null, filled_at: val ? now : null });
    }
  }

  if (fieldUpdates.length > 0) {
    await db.updateFields(fieldUpdates);
  }

  // Update signer record
  await db.updateSigner(signer.id, {
    status: "signed",
    esign_consent_accepted_at: now,
    esign_consent_version: ESIGN_CONSENT_VERSION,
    signature_type: input.signature_type,
    signature_typed_text: input.signature_typed_text?.trim() || null,
    signature_font: input.signature_font?.trim() || null,
    signature_image_key: sigImageKey,
    signed_name: input.signed_name.trim(),
    signed_title: input.signed_title?.trim() || null,
    signed_at: now,
    signed_ip: ctx.ip ?? null,
    signed_user_agent: ctx.userAgent ?? null,
    viewed_at: signer.viewed_at ?? now,
  });

  await db.appendAuditEvent({
    document_id: document.id,
    signer_id: signer.id,
    event_type: "signer.esign_consented",
    actor_name: input.signed_name.trim(),
    actor_email: signer.email,
    ip_address: ctx.ip ?? null,
    user_agent: ctx.userAgent ?? null,
    details: { consent_version: ESIGN_CONSENT_VERSION },
  });

  await db.appendAuditEvent({
    document_id: document.id,
    signer_id: signer.id,
    event_type: "signer.signed",
    actor_name: input.signed_name.trim(),
    actor_email: signer.email,
    ip_address: ctx.ip ?? null,
    user_agent: ctx.userAgent ?? null,
    details: {
      signature_type: input.signature_type,
      signed_title: input.signed_title?.trim() || null,
      fields_filled: fieldUpdates.length,
    },
  });

  const settings = await getEffectiveSettings();

  await dispatchWebhook({
    url: document.webhook_url || settings.webhook_url,
    event: "signer.signed",
    payload: {
      document_id: document.id,
      title: document.title,
      signer_id: signer.id,
      signer_name: input.signed_name.trim(),
      signer_email: signer.email,
      signed_at: now,
      signed_ip: ctx.ip ?? null,
    },
  });

  // Reload document details to check sequential unlock or full completion
  const refreshed = (await db.getDocumentWithDetails(document.id))!;
  const allSigned = refreshed.signers.every((s) => s.status === "signed");

  if (!allSigned) {
    await db.updateDocument(document.id, { status: "in_progress", updated_at: now });

    // If sequential signing, unlock the next waiting order if current order is complete
    if (document.sequential_signing) {
      const currentOrderIncomplete = refreshed.signers.some(
        (s) => s.signing_order <= signer.signing_order && s.status !== "signed"
      );
      if (!currentOrderIncomplete) {
        const waitingSigners = refreshed.signers.filter((s) => s.status === "waiting");
        if (waitingSigners.length > 0) {
          const nextOrder = Math.min(...waitingSigners.map((s) => s.signing_order));
          const toActivate = waitingSigners.filter((s) => s.signing_order === nextOrder);
          for (const nextSigner of toActivate) {
            await db.updateSigner(nextSigner.id, { status: "pending" });
            const emailRes = await sendSigningInviteEmail({
              toEmail: nextSigner.email,
              signerName: nextSigner.name,
              senderName: document.sender_name,
              documentTitle: document.title,
              description: document.description,
              signingUrl: signingUrlForToken(nextSigner.token, ctx.origin),
              expiresAt: document.expires_at,
            });
            if (emailRes.sent) {
              await db.appendAuditEvent({
                document_id: document.id,
                signer_id: nextSigner.id,
                event_type: "invite.sent",
                actor_name: document.sender_name,
                details: { recipient: nextSigner.email, sequential_unlock: true },
              });
            }
          }
        }
      }
    }

    return {
      status: "in_progress" as const,
      document_completed: false,
      signed_at: now,
      verify_url: verifyUrlForDocument(document.id, ctx.origin),
    };
  }

  // ALL SIGNERS SIGNED -> Finalize PDF + Certificate of Completion!
  const completedAt = new Date().toISOString();
  await db.appendAuditEvent({
    document_id: document.id,
    event_type: "document.completed",
    actor_name: "Firma System",
    details: {
      signer_count: refreshed.signers.length,
      completed_at: completedAt,
    },
  });

  const finalDetails = (await db.getDocumentWithDetails(document.id))!;
  const originalPdfBytes = await readBlob(finalDetails.document.original_pdf_key);

  // Load signature PNGs for every signer
  const signatureImagesBySignerId: Record<string, Buffer> = {};
  for (const s of finalDetails.signers) {
    if (s.signature_image_key) {
      try {
        signatureImagesBySignerId[s.id] = await readBlob(s.signature_image_key);
      } catch {
        // Ignore missing signature image gracefully
      }
    }
  }

  // Load any custom field PNGs
  const fieldImagesByFieldId: Record<string, Buffer> = {};
  for (const f of finalDetails.fields) {
    if (
      (f.type === "signature" || f.type === "initials") &&
      f.value &&
      (f.value.startsWith("local://") ||
        f.value.startsWith("pg://") ||
        f.value.startsWith("http://") ||
        f.value.startsWith("https://"))
    ) {
      try {
        fieldImagesByFieldId[f.id] = await readBlob(f.value);
      } catch {
        // Ignore
      }
    }
  }

  const finalPdfBytes = await finalizeSignedPdf({
    originalPdfBytes,
    document: { ...finalDetails.document, completed_at: completedAt, status: "completed" },
    signers: finalDetails.signers,
    fields: finalDetails.fields,
    auditEvents: finalDetails.audit_events,
    signatureImagesBySignerId,
    fieldImagesByFieldId,
    requestOrigin: ctx.origin,
  });

  const signedPdfSha256 = sha256Hex(finalPdfBytes);
  const signedPdfKey = await saveBlob(
    `documents/${document.id}/signed.pdf`,
    finalPdfBytes,
    "application/pdf"
  );

  await db.updateDocument(document.id, {
    status: "completed",
    signed_pdf_key: signedPdfKey,
    signed_pdf_sha256: signedPdfSha256,
    completed_at: completedAt,
    updated_at: completedAt,
  });

  const verifyUrl = verifyUrlForDocument(document.id, ctx.origin);

  // Dispatch completion webhook
  await dispatchWebhook({
    url: document.webhook_url || settings.webhook_url,
    event: "document.completed",
    payload: {
      document_id: document.id,
      title: document.title,
      completed_at: completedAt,
      original_pdf_sha256: document.original_pdf_sha256,
      signed_pdf_sha256: signedPdfSha256,
      verify_url: verifyUrl,
      signers: finalDetails.signers.map((s) => ({
        id: s.id,
        name: s.signed_name || s.name,
        email: s.email,
        signed_at: s.signed_at,
      })),
    },
  });

  // Send completed signed PDF email to all signers (+ sender/owner if configured)
  const recipients = [
    ...finalDetails.signers.map((s) => s.email),
    ...(document.sender_email ? [document.sender_email] : []),
    ...(settings.owner_email ? [settings.owner_email] : []),
  ];
  await sendCompletedDocumentEmail({
    recipients,
    documentId: document.id,
    documentTitle: document.title,
    signedPdfSha256,
    verifyUrl,
    signedPdfBytes: finalPdfBytes,
  });

  return {
    status: "completed" as const,
    document_completed: true,
    signed_at: now,
    completed_at: completedAt,
    signed_pdf_sha256: signedPdfSha256,
    verify_url: verifyUrl,
  };
}

export async function declineSignature(
  token: string,
  reason: string,
  ctx: RequestContext = {}
) {
  const db = getDb();
  const found = await db.getSignerByToken(token);
  if (!found) throw new Error("Invalid signing link.");

  const { signer, document } = found;
  if (document.status === "completed") throw new Error("Document is already completed.");
  if (document.status === "voided") throw new Error("Document is already voided.");
  if (document.status === "declined") throw new Error("Document has already been declined.");
  if (document.status === "expired") throw new Error("This signing link has expired.");
  if (document.expires_at && new Date(document.expires_at).getTime() < Date.now()) {
    await db.updateDocument(document.id, { status: "expired" });
    throw new Error("This signing link has expired.");
  }
  if (signer.status === "signed") throw new Error("You have already signed this document.");

  const now = new Date().toISOString();
  const cleanReason = (reason || "Signer declined to sign electronically").trim().slice(0, 1000);

  await db.updateSigner(signer.id, {
    status: "declined",
    declined_at: now,
    decline_reason: cleanReason,
  });

  await db.updateDocument(document.id, {
    status: "declined",
    updated_at: now,
  });

  await db.appendAuditEvent({
    document_id: document.id,
    signer_id: signer.id,
    event_type: "signer.declined",
    actor_name: signer.name,
    actor_email: signer.email,
    ip_address: ctx.ip ?? null,
    user_agent: ctx.userAgent ?? null,
    details: { reason: cleanReason },
  });

  const settings = await getEffectiveSettings();
  await dispatchWebhook({
    url: document.webhook_url || settings.webhook_url,
    event: "signer.declined",
    payload: {
      document_id: document.id,
      title: document.title,
      signer_id: signer.id,
      signer_name: signer.name,
      signer_email: signer.email,
      reason: cleanReason,
      declined_at: now,
    },
  });

  const notifyEmail = document.sender_email || settings.owner_email;
  if (notifyEmail) {
    await sendDeclinedDocumentEmail({
      toEmail: notifyEmail,
      documentId: document.id,
      documentTitle: document.title,
      signerName: signer.name,
      signerEmail: signer.email,
      reason: cleanReason,
    });
  }

  return {
    status: "declined" as const,
    declined_at: now,
    reason: cleanReason,
  };
}

export async function verifyDocumentPublic(params: {
  documentId?: string;
  sha256?: string;
}) {
  const db = getDb();
  let details: DocumentWithDetails | null = null;
  let matchedBy: "document_id" | "signed_pdf_sha256" | "original_pdf_sha256" | null = null;

  if (params.sha256) {
    const clean = params.sha256.trim().toLowerCase();
    details = await db.findDocumentByHash(clean);
    if (details) {
      matchedBy =
        details.document.signed_pdf_sha256?.toLowerCase() === clean
          ? "signed_pdf_sha256"
          : "original_pdf_sha256";
    }
  } else if (params.documentId) {
    details = await db.getDocumentWithDetails(params.documentId.trim());
    if (details) matchedBy = "document_id";
  }

  if (!details) {
    return { verified: false, matched_by: null, document: null };
  }

  const auditChain = verifyAuditChain(details.audit_events);
  const hashMatchesSigned =
    params.sha256 && details.document.signed_pdf_sha256
      ? params.sha256.trim().toLowerCase() === details.document.signed_pdf_sha256.toLowerCase()
      : null;

  return {
    verified: auditChain.valid,
    matched_by: matchedBy,
    hash_matches_signed_pdf: hashMatchesSigned,
    audit_chain: auditChain,
    document: {
      id: details.document.id,
      title: details.document.title,
      status: details.document.status,
      sender_name: details.document.sender_name,
      page_count: details.document.page_count,
      original_pdf_sha256: details.document.original_pdf_sha256,
      signed_pdf_sha256: details.document.signed_pdf_sha256,
      created_at: details.document.created_at,
      completed_at: details.document.completed_at,
      signers: details.signers.map((s) => ({
        name: s.signed_name || s.name,
        role: s.role,
        status: s.status,
        signed_at: s.signed_at,
        esign_consent_version: s.esign_consent_version,
        esign_consent_accepted_at: s.esign_consent_accepted_at,
      })),
      audit_events: details.audit_events.map((e) => ({
        id: e.id,
        event_type: e.event_type,
        actor_name: e.actor_name,
        created_at: e.created_at,
        event_hash: e.event_hash,
      })),
    },
  };
}
