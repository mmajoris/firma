import crypto from "node:crypto";
import zlib from "node:zlib";
import { getConfig, signingUrlForToken, verifyUrlForDocument } from "./config";
import {
  computeAuditEventHash,
  hmacSha256Hex,
  sha256Hex,
  timingSafeEqualStr,
} from "./crypto";
import { finalizeSignedPdf, inspectPdf, verifyAuditChain } from "./pdf/signer";
import { typesetDocumentToPdf } from "./pdf/typesetter";
import {
  createDocumentInputSchema,
  formatDocumentSummary,
  type RequestContext,
} from "./service";
import {
  ESIGN_CONSENT_VERSION,
  type AuditEventRecord,
  type AuditEventType,
  type DocumentRecord,
  type DocumentStatus,
  type FieldRecord,
  type SignerRecord,
} from "./types";

export const SANDBOX_TTL_MS = 60 * 60 * 1000; // 1 hour
export const SANDBOX_TOKEN_PREFIX = "sbx_";
export const SANDBOX_MEM_TOKEN_PREFIX = "sbx_mem_";
export const SANDBOX_DOC_PREFIX = "doc_sbx_";

const SANDBOX_MAX_DOCS = 100;
const SANDBOX_RATE_LIMIT_PER_IP = 30;
const SANDBOX_MAX_CONTENT_CHARS = 12_000;
const SANDBOX_MAX_SIGNERS = 5;
const SANDBOX_MAX_TOKEN_LEN = 6_500;
const SANDBOX_MAX_PDF_BYTES = 350 * 1024;
const SANDBOX_MAX_SIGNATURE_BYTES = 250 * 1024;

export class SandboxExpiredError extends Error {
  constructor(message = "This sandbox document expired after 1 hour. Create a new one via /mcp.") {
    super(message);
    this.name = "SandboxExpiredError";
  }
}

export function isSandboxToken(token?: string | null): boolean {
  return Boolean(token && token.startsWith(SANDBOX_TOKEN_PREFIX));
}

export function isSandboxDocumentId(id?: string | null): boolean {
  return Boolean(id && id.startsWith(SANDBOX_DOC_PREFIX));
}

interface StatelessSandboxTokenPayload {
  v: 1;
  docId: string;
  title: string;
  desc?: string;
  src: "markdown" | "html";
  content: string;
  sender: string;
  senderEmail?: string;
  seq: boolean;
  signers: Array<{
    id: string;
    name: string;
    email: string;
    role?: string;
    order: number;
  }>;
  idx: number;
  iat: number;
  exp: number;
}

export interface SandboxEntry {
  scope: string;
  document: DocumentRecord;
  signers: SignerRecord[];
  fields: FieldRecord[];
  audit_events: AuditEventRecord[];
  originalPdfBytes: Buffer;
  signedPdfBytes: Buffer | null;
  signatureImagesBySignerId: Record<string, Buffer>;
  expiresAtMs: number;
}

interface SandboxGlobalState {
  docs: Map<string, SandboxEntry>;
  tokenIndex: Map<string, { docId: string; signerId: string; expiresAtMs: number }>;
  rateLimits: Map<string, number[]>;
}

const globalForSandbox = globalThis as typeof globalThis & {
  __firmaSandboxState?: SandboxGlobalState;
};

function getState(): SandboxGlobalState {
  if (!globalForSandbox.__firmaSandboxState) {
    globalForSandbox.__firmaSandboxState = {
      docs: new Map(),
      tokenIndex: new Map(),
      rateLimits: new Map(),
    };
  }
  return globalForSandbox.__firmaSandboxState;
}

export function resetSandboxStoreForTests(): void {
  const s = getState();
  s.docs.clear();
  s.tokenIndex.clear();
  s.rateLimits.clear();
}

function pruneExpired(): void {
  const now = Date.now();
  const s = getState();
  for (const [docId, entry] of s.docs.entries()) {
    if (entry.expiresAtMs <= now) {
      s.docs.delete(docId);
    }
  }
  for (const [tok, ref] of s.tokenIndex.entries()) {
    if (ref.expiresAtMs <= now || !s.docs.has(ref.docId)) {
      s.tokenIndex.delete(tok);
    }
  }
  const cutoff = now - SANDBOX_TTL_MS;
  for (const [ip, hits] of s.rateLimits.entries()) {
    const recent = hits.filter((t) => t > cutoff);
    if (recent.length === 0) {
      s.rateLimits.delete(ip);
    } else {
      s.rateLimits.set(ip, recent);
    }
  }
}

function enforceRateLimit(ip: string): void {
  const now = Date.now();
  const cutoff = now - SANDBOX_TTL_MS;
  const s = getState();
  const key = ip || "unknown";
  const recent = (s.rateLimits.get(key) || []).filter((t) => t > cutoff);
  if (recent.length >= SANDBOX_RATE_LIMIT_PER_IP) {
    throw new Error(
      `Public sandbox rate limit exceeded (${SANDBOX_RATE_LIMIT_PER_IP} documents per hour per IP). Self-host Firma for unlimited usage.`
    );
  }
  recent.push(now);
  s.rateLimits.set(key, recent);
}

function storeEntry(entry: SandboxEntry): void {
  const s = getState();
  pruneExpired();
  while (s.docs.size >= SANDBOX_MAX_DOCS) {
    const oldestKey = s.docs.keys().next().value;
    if (!oldestKey) break;
    s.docs.delete(oldestKey);
  }
  s.docs.set(entry.document.id, entry);
  for (const signer of entry.signers) {
    s.tokenIndex.set(signer.token, {
      docId: entry.document.id,
      signerId: signer.id,
      expiresAtMs: entry.expiresAtMs,
    });
  }
}

function encodeStatelessToken(payload: StatelessSandboxTokenPayload): string {
  const { sandboxSecret } = getConfig();
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  const compressed = zlib.deflateRawSync(json, { level: 9 });
  const encoded = compressed.toString("base64url");
  const mac = hmacSha256Hex(sandboxSecret, `sbx1.${encoded}`).slice(0, 32);
  return `${SANDBOX_TOKEN_PREFIX}${encoded}.${mac}`;
}

function decodeStatelessToken(
  token: string
): { payload: StatelessSandboxTokenPayload; expired: boolean } | null {
  if (!token.startsWith(SANDBOX_TOKEN_PREFIX) || token.startsWith(SANDBOX_MEM_TOKEN_PREFIX)) {
    return null;
  }
  const rest = token.slice(SANDBOX_TOKEN_PREFIX.length);
  const dotIdx = rest.lastIndexOf(".");
  if (dotIdx <= 0) return null;

  const encoded = rest.slice(0, dotIdx);
  const mac = rest.slice(dotIdx + 1);
  if (!encoded || mac.length !== 32) return null;

  const { sandboxSecret } = getConfig();
  const expectedMac = hmacSha256Hex(sandboxSecret, `sbx1.${encoded}`).slice(0, 32);
  if (!timingSafeEqualStr(mac, expectedMac)) return null;

  try {
    const raw = zlib.inflateRawSync(Buffer.from(encoded, "base64url"), {
      maxOutputLength: 64 * 1024,
    });
    const parsed = JSON.parse(raw.toString("utf8")) as StatelessSandboxTokenPayload;
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.docId !== "string" ||
      typeof parsed.title !== "string" ||
      typeof parsed.content !== "string" ||
      !Array.isArray(parsed.signers) ||
      typeof parsed.idx !== "number" ||
      !parsed.signers[parsed.idx]
    ) {
      return null;
    }
    return {
      payload: parsed,
      expired: Date.now() > parsed.exp,
    };
  } catch {
    return null;
  }
}

function appendSandboxAuditEvent(
  entry: SandboxEntry,
  params: {
    signer_id?: string | null;
    event_type: AuditEventType;
    actor_name?: string | null;
    actor_email?: string | null;
    ip_address?: string | null;
    user_agent?: string | null;
    details?: Record<string, unknown>;
    created_at?: string;
    id?: string;
  }
): AuditEventRecord {
  const prev = entry.audit_events[entry.audit_events.length - 1];
  const prev_hash = prev ? prev.event_hash : null;
  const created_at = params.created_at || new Date().toISOString();
  const id = params.id || `evt_sbx_${crypto.randomBytes(6).toString("hex")}`;
  const details = params.details || {};
  const event_hash = computeAuditEventHash({
    id,
    document_id: entry.document.id,
    signer_id: params.signer_id ?? null,
    event_type: params.event_type,
    actor_name: params.actor_name ?? null,
    actor_email: params.actor_email ?? null,
    ip_address: params.ip_address ?? null,
    user_agent: params.user_agent ?? null,
    details,
    prev_hash,
    created_at,
  });
  const record: AuditEventRecord = {
    id,
    document_id: entry.document.id,
    signer_id: params.signer_id ?? null,
    event_type: params.event_type,
    actor_name: params.actor_name ?? null,
    actor_email: params.actor_email ?? null,
    ip_address: params.ip_address ?? null,
    user_agent: params.user_agent ?? null,
    details,
    prev_hash,
    event_hash,
    created_at,
  };
  entry.audit_events.push(record);
  return record;
}

async function hydrateFromStatelessPayload(
  payload: StatelessSandboxTokenPayload
): Promise<SandboxEntry> {
  const createdAt = new Date(payload.iat).toISOString();
  const expiresAt = new Date(payload.exp).toISOString();
  const { pdfBytes, pageCount } = await typesetDocumentToPdf({
    title: payload.title,
    content: payload.content,
    format: payload.src,
    senderName: payload.sender,
    documentId: payload.docId,
    preparedDateIso: createdAt,
  });
  const originalPdfBytes = Buffer.from(pdfBytes);
  const originalSha256 = sha256Hex(originalPdfBytes);

  const minOrder = Math.min(...payload.signers.map((s) => s.order));
  const signers: SignerRecord[] = payload.signers.map((s, idx) => ({
    id: s.id,
    document_id: payload.docId,
    name: s.name,
    email: s.email,
    role: s.role || null,
    signing_order: s.order,
    token: encodeStatelessToken({ ...payload, idx }),
    status: payload.seq && s.order > minOrder ? "waiting" : "pending",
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
    created_at: createdAt,
  }));

  const document: DocumentRecord = {
    id: payload.docId,
    title: payload.title,
    description: payload.desc || null,
    source_type: payload.src,
    status: "pending",
    signing_mode: "signature_block",
    sequential_signing: payload.seq,
    original_pdf_key: `sandbox://${payload.docId}/original.pdf`,
    original_pdf_sha256: originalSha256,
    original_pdf_bytes: originalPdfBytes.byteLength,
    page_count: pageCount,
    signed_pdf_key: null,
    signed_pdf_sha256: null,
    sender_name: payload.sender,
    sender_email: payload.senderEmail || null,
    webhook_url: null,
    metadata: { sandbox: true },
    expires_at: expiresAt,
    created_at: createdAt,
    updated_at: createdAt,
    completed_at: null,
    voided_at: null,
    void_reason: null,
  };

  const entry: SandboxEntry = {
    scope: "stateless",
    document,
    signers,
    fields: [],
    audit_events: [],
    originalPdfBytes,
    signedPdfBytes: null,
    signatureImagesBySignerId: {},
    expiresAtMs: payload.exp,
  };

  appendSandboxAuditEvent(entry, {
    id: `evt_sbx_init_${payload.docId.slice(-8)}`,
    event_type: "document.created",
    actor_name: payload.sender,
    actor_email: payload.senderEmail || null,
    created_at: createdAt,
    details: {
      source_type: payload.src,
      signing_mode: "signature_block",
      original_pdf_sha256: originalSha256,
      signer_count: signers.length,
      page_count: pageCount,
      sandbox: true,
    },
  });

  storeEntry(entry);
  return entry;
}

export async function createSandboxDocument(
  rawInput: unknown,
  scope: string,
  ctx: RequestContext = {}
) {
  pruneExpired();
  enforceRateLimit(ctx.ip || "unknown");

  const input = createDocumentInputSchema.parse(rawInput);

  if (input.pdf_url) {
    throw new Error(
      "Public sandbox disables pdf_url fetching for security. Pass markdown, html, or a small pdf_base64 (<= 350 KB) instead."
    );
  }
  if (input.webhook_url) {
    throw new Error(
      "Public sandbox disables outbound webhooks for security. Omit webhook_url in sandbox mode or self-host Firma."
    );
  }
  if (input.signers.length > SANDBOX_MAX_SIGNERS) {
    throw new Error(
      `Public sandbox supports up to ${SANDBOX_MAX_SIGNERS} signers per document.`
    );
  }

  const nowMs = Date.now();
  const expiresAtMs = nowMs + SANDBOX_TTL_MS;
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(expiresAtMs).toISOString();
  const docId = `${SANDBOX_DOC_PREFIX}${crypto.randomBytes(8).toString("hex")}`;
  const senderName = (input.sender_name?.trim() || "Firma Sandbox").slice(0, 120);
  const senderEmail = input.sender_email?.trim().toLowerCase() || undefined;
  const sequential = Boolean(input.sequential_signing);
  const title = input.title.trim().slice(0, 180);
  const description = input.description?.trim().slice(0, 500) || undefined;

  const signerSeeds = input.signers.map((s, idx) => ({
    id: `sgn_sbx_${crypto.randomBytes(6).toString("hex")}`,
    name: s.name.trim().slice(0, 120),
    email: s.email.trim().toLowerCase().slice(0, 160),
    role: s.role?.trim().slice(0, 100) || undefined,
    order: s.signing_order ?? (sequential ? idx + 1 : 1),
  }));

  let originalPdfBytes: Buffer;
  let pageCount: number;
  let sourceType: "markdown" | "html" | "pdf";
  let signers: SignerRecord[];
  const minOrder = Math.min(...signerSeeds.map((s) => s.order));

  if (input.markdown || input.html) {
    sourceType = input.html ? "html" : "markdown";
    const content = (input.html || input.markdown || "").trim();
    if (content.length > SANDBOX_MAX_CONTENT_CHARS) {
      throw new Error(
        `Public sandbox limits markdown/html content to ${SANDBOX_MAX_CONTENT_CHARS} characters.`
      );
    }

    const typeset = await typesetDocumentToPdf({
      title,
      content,
      format: sourceType,
      senderName,
      documentId: docId,
      preparedDateIso: createdAt,
    });
    originalPdfBytes = Buffer.from(typeset.pdfBytes);
    pageCount = typeset.pageCount;

    const basePayload: Omit<StatelessSandboxTokenPayload, "idx"> = {
      v: 1,
      docId,
      title,
      ...(description ? { desc: description } : {}),
      src: sourceType,
      content,
      sender: senderName,
      ...(senderEmail ? { senderEmail } : {}),
      seq: sequential,
      signers: signerSeeds,
      iat: nowMs,
      exp: expiresAtMs,
    };

    signers = signerSeeds.map((s, idx) => {
      const token = encodeStatelessToken({ ...basePayload, idx });
      if (token.length > SANDBOX_MAX_TOKEN_LEN) {
        throw new Error(
          "Document content is too large to encode into a stateless sandbox signing link. Shorten the markdown/html or self-host Firma."
        );
      }
      return {
        id: s.id,
        document_id: docId,
        name: s.name,
        email: s.email,
        role: s.role || null,
        signing_order: s.order,
        token,
        status: sequential && s.order > minOrder ? "waiting" : "pending",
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
        created_at: createdAt,
      };
    });
  } else {
    // pdf_base64
    sourceType = "pdf";
    const cleanBase64 = (input.pdf_base64 || "").replace(/^data:application\/pdf;base64,/, "").trim();
    originalPdfBytes = Buffer.from(cleanBase64, "base64");
    if (originalPdfBytes.byteLength === 0 || originalPdfBytes.byteLength > SANDBOX_MAX_PDF_BYTES) {
      throw new Error(
        `Public sandbox limits pdf_base64 uploads to ${Math.round(SANDBOX_MAX_PDF_BYTES / 1024)} KB. Use markdown/html or self-host Firma for larger PDFs.`
      );
    }
    const inspected = await inspectPdf(originalPdfBytes);
    pageCount = inspected.pageCount;

    signers = signerSeeds.map((s) => ({
      id: s.id,
      document_id: docId,
      name: s.name,
      email: s.email,
      role: s.role || null,
      signing_order: s.order,
      token: `${SANDBOX_MEM_TOKEN_PREFIX}${crypto.randomBytes(24).toString("base64url")}`,
      status: sequential && s.order > minOrder ? "waiting" : "pending",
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
      created_at: createdAt,
    }));
  }

  const originalSha256 = sha256Hex(originalPdfBytes);

  const fieldRecords: FieldRecord[] = [];
  if (input.fields && input.fields.length > 0) {
    for (const f of input.fields) {
      let matchedSigner: SignerRecord | undefined;
      if (f.signer_email) {
        matchedSigner = signers.find((s) => s.email === f.signer_email!.trim().toLowerCase());
      } else if (typeof f.signer_index === "number") {
        matchedSigner = signers[f.signer_index];
      } else if (signers.length === 1) {
        matchedSigner = signers[0];
      }
      if (!matchedSigner) {
        throw new Error(
          `Field on page ${f.page} could not be matched to a signer (specify signer_email or signer_index).`
        );
      }
      if (f.page > pageCount) {
        throw new Error(`Field references page ${f.page}, but PDF only has ${pageCount} page(s).`);
      }
      fieldRecords.push({
        id: `fld_sbx_${crypto.randomBytes(6).toString("hex")}`,
        document_id: docId,
        signer_id: matchedSigner.id,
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

  const document: DocumentRecord = {
    id: docId,
    title,
    description: description || null,
    source_type: sourceType,
    status: "pending",
    signing_mode: fieldRecords.length > 0 ? "placed_fields" : "signature_block",
    sequential_signing: sequential,
    original_pdf_key: `sandbox://${docId}/original.pdf`,
    original_pdf_sha256: originalSha256,
    original_pdf_bytes: originalPdfBytes.byteLength,
    page_count: pageCount,
    signed_pdf_key: null,
    signed_pdf_sha256: null,
    sender_name: senderName,
    sender_email: senderEmail || null,
    webhook_url: null,
    metadata: { ...(input.metadata || {}), sandbox: true },
    expires_at: expiresAt,
    created_at: createdAt,
    updated_at: createdAt,
    completed_at: null,
    voided_at: null,
    void_reason: null,
  };

  const entry: SandboxEntry = {
    scope,
    document,
    signers,
    fields: fieldRecords,
    audit_events: [],
    originalPdfBytes,
    signedPdfBytes: null,
    signatureImagesBySignerId: {},
    expiresAtMs,
  };

  appendSandboxAuditEvent(entry, {
    id: `evt_sbx_init_${docId.slice(-8)}`,
    event_type: "document.created",
    actor_name: senderName,
    actor_email: senderEmail || null,
    ip_address: ctx.ip ?? null,
    user_agent: ctx.userAgent ?? null,
    created_at: createdAt,
    details: {
      source_type: sourceType,
      signing_mode: document.signing_mode,
      original_pdf_sha256: originalSha256,
      signer_count: signers.length,
      page_count: pageCount,
      sandbox: true,
    },
  });

  storeEntry(entry);

  return {
    ...formatDocumentSummary(
      {
        document: entry.document,
        signers: entry.signers,
        fields: entry.fields,
        audit_events: entry.audit_events,
      },
      ctx.origin
    ),
    sandbox: true,
    email_deliveries: [],
    sandbox_notice:
      "Public MCP sandbox document — auto-expires in 1 hour, emails are disabled, and nothing is permanently stored. Open any signing_url in a browser to complete signing.",
  };
}

export function getSandboxEntryById(documentId: string): SandboxEntry | null {
  pruneExpired();
  return getState().docs.get(documentId) || null;
}

export function listSandboxDocumentSummaries(
  scope: string,
  options: { status?: DocumentStatus; limit?: number; offset?: number } = {},
  origin?: string
) {
  pruneExpired();
  const s = getState();
  let entries = Array.from(s.docs.values()).filter((e) => e.scope === scope);
  if (options.status) {
    entries = entries.filter((e) => e.document.status === options.status);
  }
  entries.sort((a, b) => (b.document.created_at > a.document.created_at ? 1 : -1));
  const total = entries.length;
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 25;
  const page = entries.slice(offset, offset + limit);
  return {
    sandbox: true,
    total,
    documents: page.map((entry) =>
      formatDocumentSummary(
        {
          document: entry.document,
          signers: entry.signers,
          fields: entry.fields,
          audit_events: entry.audit_events,
        },
        origin
      )
    ),
  };
}

export function getSandboxDocumentSummary(documentId: string, origin?: string) {
  const entry = getSandboxEntryById(documentId);
  if (!entry) return null;
  return {
    ...formatDocumentSummary(
      {
        document: entry.document,
        signers: entry.signers,
        fields: entry.fields,
        audit_events: entry.audit_events,
      },
      origin
    ),
    sandbox: true,
  };
}

export function voidSandboxDocument(
  documentId: string,
  reason: string,
  ctx: RequestContext = {}
) {
  const entry = getSandboxEntryById(documentId);
  if (!entry) {
    throw new Error(
      `Sandbox document not found or expired: ${documentId} (sandbox documents expire after 1 hour).`
    );
  }
  if (entry.document.status === "completed") {
    throw new Error("Cannot void an already completed document.");
  }
  if (entry.document.status === "voided") {
    throw new Error("Document is already voided.");
  }
  const now = new Date().toISOString();
  entry.document.status = "voided";
  entry.document.voided_at = now;
  entry.document.void_reason = reason.trim();
  entry.document.updated_at = now;

  appendSandboxAuditEvent(entry, {
    event_type: "document.voided",
    actor_name: entry.document.sender_name,
    actor_email: entry.document.sender_email,
    ip_address: ctx.ip ?? null,
    user_agent: ctx.userAgent ?? null,
    details: { reason: reason.trim(), sandbox: true },
  });

  return getSandboxDocumentSummary(documentId, ctx.origin);
}

export function sendSandboxReminder(
  documentId: string,
  signerLookup: string,
  ctx: RequestContext = {}
) {
  const entry = getSandboxEntryById(documentId);
  if (!entry) {
    throw new Error(
      `Sandbox document not found or expired: ${documentId} (sandbox documents expire after 1 hour).`
    );
  }
  const needle = signerLookup.trim().toLowerCase();
  const signer = entry.signers.find(
    (s) => s.id.toLowerCase() === needle || s.email.toLowerCase() === needle
  );
  if (!signer) {
    throw new Error(`Signer not found on document ${documentId}: ${signerLookup}`);
  }
  return {
    sandbox: true,
    document_id: entry.document.id,
    signer_id: signer.id,
    signer_email: signer.email,
    status: signer.status,
    signing_url: signingUrlForToken(signer.token, ctx.origin),
    email_sent: false,
    note: "Public sandbox does not send real emails; share signing_url directly.",
  };
}

export async function resolveSandboxToken(
  token: string
): Promise<{ entry: SandboxEntry; signer: SignerRecord } | null> {
  pruneExpired();
  const s = getState();

  const indexed = s.tokenIndex.get(token);
  if (indexed) {
    const entry = s.docs.get(indexed.docId);
    if (entry) {
      if (Date.now() > entry.expiresAtMs) {
        s.docs.delete(indexed.docId);
        s.tokenIndex.delete(token);
        throw new SandboxExpiredError();
      }
      const signer = entry.signers.find((x) => x.id === indexed.signerId);
      if (signer) return { entry, signer };
    }
  }

  const decoded = decodeStatelessToken(token);
  if (!decoded) return null;
  if (decoded.expired) {
    throw new SandboxExpiredError();
  }

  // Check if docId already exists in warm memory (e.g. another signer already hydrated it)
  const existing = s.docs.get(decoded.payload.docId);
  if (existing) {
    const signer = existing.signers[decoded.payload.idx];
    if (signer) return { entry: existing, signer };
  }

  const entry = await hydrateFromStatelessPayload(decoded.payload);
  const signer = entry.signers[decoded.payload.idx];
  if (!signer) return null;
  return { entry, signer };
}

export async function getSandboxSignerSession(
  token: string,
  ctx: RequestContext = {},
  recordView = true
) {
  const resolved = await resolveSandboxToken(token);
  if (!resolved) return null;

  const { entry, signer } = resolved;
  const { document, signers, fields } = entry;

  if (recordView && signer.status === "pending" && document.status !== "voided" && document.status !== "declined") {
    const now = new Date().toISOString();
    signer.status = "viewed";
    signer.viewed_at = now;
    appendSandboxAuditEvent(entry, {
      signer_id: signer.id,
      event_type: "signer.viewed",
      actor_name: signer.name,
      actor_email: signer.email,
      ip_address: ctx.ip ?? null,
      user_agent: ctx.userAgent ?? null,
      details: { signing_order: signer.signing_order, sandbox: true },
    });
  }

  return {
    sandbox: true,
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
    fields: fields.filter((f) => f.signer_id === signer.id),
  };
}

export async function submitSandboxSignature(
  token: string,
  rawBody: {
    esign_consent?: boolean;
    signed_name?: string;
    signed_title?: string;
    signature_type?: "draw" | "type";
    signature_typed_text?: string;
    signature_font?: string;
    signature_png_base64?: string;
    field_values?: Record<string, { value: string | null }>;
  },
  ctx: RequestContext = {}
) {
  const resolved = await resolveSandboxToken(token);
  if (!resolved) {
    throw new Error("Invalid or expired sandbox signing link.");
  }

  const { entry, signer } = resolved;
  const { document } = entry;

  if (document.status === "completed") throw new Error("This document has already been completed.");
  if (document.status === "voided") throw new Error("This document has been voided.");
  if (document.status === "declined") throw new Error("This document has been declined.");
  if (signer.status === "signed") throw new Error("You have already signed this document.");
  if (signer.status === "waiting") {
    throw new Error("Waiting on an earlier signer before your turn opens.");
  }
  if (!rawBody.esign_consent) {
    throw new Error("ESIGN electronic signature consent is required.");
  }

  const signedName = (rawBody.signed_name || "").trim().slice(0, 120);
  if (!signedName) throw new Error("Signer full name is required.");
  const signedTitle = (rawBody.signed_title || "").trim().slice(0, 120) || null;
  const sigType = rawBody.signature_type === "type" ? "type" : "draw";

  const rawPng = (rawBody.signature_png_base64 || "")
    .replace(/^data:image\/png;base64,/, "")
    .trim();
  if (!rawPng) throw new Error("Signature image is required.");
  const sigBuffer = Buffer.from(rawPng, "base64");
  if (
    sigBuffer.length < 8 ||
    sigBuffer.length > SANDBOX_MAX_SIGNATURE_BYTES ||
    sigBuffer[0] !== 0x89 ||
    sigBuffer[1] !== 0x50 ||
    sigBuffer[2] !== 0x4e ||
    sigBuffer[3] !== 0x47
  ) {
    throw new Error("Invalid or oversized PNG signature data.");
  }

  const now = new Date().toISOString();

  // Apply any placed field values
  if (rawBody.field_values) {
    for (const f of entry.fields.filter((fld) => fld.signer_id === signer.id)) {
      const provided = rawBody.field_values[f.id];
      if (f.type === "signature") {
        f.value = `sandbox://${document.id}/sig_${signer.id}.png`;
        f.filled_at = now;
      } else if (provided) {
        f.value = provided.value;
        f.filled_at = now;
      }
    }
  }

  signer.status = "signed";
  signer.esign_consent_accepted_at = now;
  signer.esign_consent_version = ESIGN_CONSENT_VERSION;
  signer.signature_type = sigType;
  signer.signature_typed_text = rawBody.signature_typed_text?.slice(0, 120) || null;
  signer.signature_font = rawBody.signature_font?.slice(0, 40) || null;
  signer.signature_image_key = `sandbox://${document.id}/sig_${signer.id}.png`;
  signer.signed_name = signedName;
  signer.signed_title = signedTitle;
  signer.signed_at = now;
  signer.signed_ip = ctx.ip || "127.0.0.1";
  signer.signed_user_agent = ctx.userAgent || "Browser";
  entry.signatureImagesBySignerId[signer.id] = sigBuffer;

  appendSandboxAuditEvent(entry, {
    signer_id: signer.id,
    event_type: "signer.esign_consented",
    actor_name: signedName,
    actor_email: signer.email,
    ip_address: ctx.ip ?? null,
    user_agent: ctx.userAgent ?? null,
    details: { version: ESIGN_CONSENT_VERSION, sandbox: true },
  });
  appendSandboxAuditEvent(entry, {
    signer_id: signer.id,
    event_type: "signer.signed",
    actor_name: signedName,
    actor_email: signer.email,
    ip_address: ctx.ip ?? null,
    user_agent: ctx.userAgent ?? null,
    details: { signature_type: sigType, sandbox: true },
  });

  const remaining = entry.signers.filter((s) => s.status !== "signed");
  if (remaining.length > 0) {
    document.status = "in_progress";
    document.updated_at = now;
    if (document.sequential_signing) {
      const activeOrders = entry.signers
        .filter((s) => s.status === "pending" || s.status === "viewed")
        .map((s) => s.signing_order);
      if (activeOrders.length === 0) {
        const waitingSigners = entry.signers.filter((s) => s.status === "waiting");
        if (waitingSigners.length > 0) {
          const nextOrder = Math.min(...waitingSigners.map((s) => s.signing_order));
          for (const ws of waitingSigners.filter((s) => s.signing_order === nextOrder)) {
            ws.status = "pending";
          }
        }
      }
    }
    return {
      sandbox: true,
      status: "in_progress" as const,
      document_completed: false,
      signed_at: now,
      verify_url: verifyUrlForDocument(document.id, ctx.origin),
    };
  }

  // All signers completed -> flatten & seal PDF!
  const completedAt = new Date().toISOString();
  appendSandboxAuditEvent(entry, {
    event_type: "document.completed",
    actor_name: "Firma System",
    details: { signer_count: entry.signers.length, completed_at: completedAt, sandbox: true },
  });

  const fieldImagesByFieldId: Record<string, Buffer> = {};
  for (const f of entry.fields) {
    if (f.type === "signature" && entry.signatureImagesBySignerId[f.signer_id]) {
      fieldImagesByFieldId[f.id] = entry.signatureImagesBySignerId[f.signer_id];
    }
  }

  const finalPdfBytes = await finalizeSignedPdf({
    originalPdfBytes: entry.originalPdfBytes,
    document: { ...document, status: "completed", completed_at: completedAt },
    signers: entry.signers,
    fields: entry.fields,
    auditEvents: entry.audit_events,
    signatureImagesBySignerId: entry.signatureImagesBySignerId,
    fieldImagesByFieldId,
    requestOrigin: ctx.origin,
  });

  const signedPdfBuffer = Buffer.from(finalPdfBytes);
  const signedPdfSha256 = sha256Hex(signedPdfBuffer);
  entry.signedPdfBytes = signedPdfBuffer;
  document.status = "completed";
  document.signed_pdf_key = `sandbox://${document.id}/signed.pdf`;
  document.signed_pdf_sha256 = signedPdfSha256;
  document.completed_at = completedAt;
  document.updated_at = completedAt;

  const verifyUrl = verifyUrlForDocument(document.id, ctx.origin);
  const auditChain = verifyAuditChain(entry.audit_events);
  const slug =
    document.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || document.id;

  return {
    sandbox: true,
    status: "completed" as const,
    document_completed: true,
    signed_at: now,
    completed_at: completedAt,
    signed_pdf_sha256: signedPdfSha256,
    verify_url: verifyUrl,
    filename: `${slug}-signed.pdf`,
    pdf_base64: signedPdfBuffer.toString("base64"),
    verification_record: {
      verified: auditChain.valid,
      matched_by: "signed_pdf_sha256" as const,
      hash_matches_signed_pdf: true,
      sandbox: true,
      audit_chain: auditChain,
      document: {
        id: document.id,
        title: document.title,
        status: document.status,
        sender_name: document.sender_name,
        page_count: document.page_count,
        original_pdf_sha256: document.original_pdf_sha256,
        signed_pdf_sha256: signedPdfSha256,
        created_at: document.created_at,
        completed_at: completedAt,
        signers: entry.signers.map((s) => ({
          name: s.signed_name || s.name,
          role: s.role,
          status: s.status,
          signed_at: s.signed_at,
          esign_consent_version: s.esign_consent_version,
          esign_consent_accepted_at: s.esign_consent_accepted_at,
        })),
        audit_events: entry.audit_events.map((e) => ({
          id: e.id,
          event_type: e.event_type,
          actor_name: e.actor_name,
          created_at: e.created_at,
          event_hash: e.event_hash,
        })),
      },
    },
  };
}

export async function declineSandboxSignature(
  token: string,
  reason: string,
  ctx: RequestContext = {}
) {
  const resolved = await resolveSandboxToken(token);
  if (!resolved) throw new Error("Invalid or expired sandbox signing link.");
  const { entry, signer } = resolved;
  if (entry.document.status === "completed") throw new Error("Document is already completed.");
  if (entry.document.status === "voided") throw new Error("Document is already voided.");
  if (signer.status === "signed") throw new Error("You have already signed this document.");

  const now = new Date().toISOString();
  const cleanReason = (reason || "Signer declined to sign electronically").trim().slice(0, 1000);
  signer.status = "declined";
  signer.declined_at = now;
  signer.decline_reason = cleanReason;
  entry.document.status = "declined";
  entry.document.updated_at = now;

  appendSandboxAuditEvent(entry, {
    signer_id: signer.id,
    event_type: "signer.declined",
    actor_name: signer.name,
    actor_email: signer.email,
    ip_address: ctx.ip ?? null,
    user_agent: ctx.userAgent ?? null,
    details: { reason: cleanReason, sandbox: true },
  });

  return {
    sandbox: true,
    status: "declined" as const,
    declined_at: now,
    reason: cleanReason,
  };
}

export function verifySandboxPublic(params: { documentId?: string; sha256?: string }) {
  pruneExpired();
  const s = getState();
  let entry: SandboxEntry | null = null;
  let matchedBy: "document_id" | "signed_pdf_sha256" | "original_pdf_sha256" | null = null;

  if (params.sha256) {
    const needle = params.sha256.trim().toLowerCase();
    for (const candidate of s.docs.values()) {
      if (candidate.document.signed_pdf_sha256?.toLowerCase() === needle) {
        entry = candidate;
        matchedBy = "signed_pdf_sha256";
        break;
      }
      if (candidate.document.original_pdf_sha256.toLowerCase() === needle) {
        entry = candidate;
        matchedBy = "original_pdf_sha256";
        break;
      }
    }
  } else if (params.documentId) {
    entry = s.docs.get(params.documentId.trim()) || null;
    if (entry) matchedBy = "document_id";
  }

  if (!entry) return null;

  const auditChain = verifyAuditChain(entry.audit_events);
  const hashMatchesSigned =
    params.sha256 && entry.document.signed_pdf_sha256
      ? params.sha256.trim().toLowerCase() === entry.document.signed_pdf_sha256.toLowerCase()
      : null;

  return {
    verified: auditChain.valid,
    matched_by: matchedBy,
    hash_matches_signed_pdf: hashMatchesSigned,
    sandbox: true,
    audit_chain: auditChain,
    document: {
      id: entry.document.id,
      title: entry.document.title,
      status: entry.document.status,
      sender_name: entry.document.sender_name,
      page_count: entry.document.page_count,
      original_pdf_sha256: entry.document.original_pdf_sha256,
      signed_pdf_sha256: entry.document.signed_pdf_sha256,
      created_at: entry.document.created_at,
      completed_at: entry.document.completed_at,
      signers: entry.signers.map((sgn) => ({
        name: sgn.signed_name || sgn.name,
        role: sgn.role,
        status: sgn.status,
        signed_at: sgn.signed_at,
        esign_consent_version: sgn.esign_consent_version,
        esign_consent_accepted_at: sgn.esign_consent_accepted_at,
      })),
      audit_events: entry.audit_events.map((e) => ({
        id: e.id,
        event_type: e.event_type,
        actor_name: e.actor_name,
        created_at: e.created_at,
        event_hash: e.event_hash,
      })),
    },
  };
}
