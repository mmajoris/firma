export type DocumentStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "declined"
  | "voided"
  | "expired";

export type SourceType = "pdf" | "markdown" | "html";

export type SigningMode = "signature_block" | "placed_fields";

export type SignerStatus =
  | "waiting"
  | "pending"
  | "viewed"
  | "signed"
  | "declined";

export type FieldType = "signature" | "initials" | "date" | "text" | "checkbox";

export type AuditEventType =
  | "document.created"
  | "invite.sent"
  | "signer.viewed"
  | "signer.esign_consented"
  | "signer.signed"
  | "signer.declined"
  | "document.completed"
  | "document.voided"
  | "document.downloaded";

export interface DocumentRecord {
  id: string;
  title: string;
  description: string | null;
  source_type: SourceType;
  status: DocumentStatus;
  signing_mode: SigningMode;
  sequential_signing: boolean;
  original_pdf_key: string;
  original_pdf_sha256: string;
  original_pdf_bytes: number;
  page_count: number;
  signed_pdf_key: string | null;
  signed_pdf_sha256: string | null;
  sender_name: string;
  sender_email: string | null;
  webhook_url: string | null;
  metadata: Record<string, unknown>;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
}

export interface SignerRecord {
  id: string;
  document_id: string;
  name: string;
  email: string;
  role: string | null;
  signing_order: number;
  token: string;
  status: SignerStatus;
  esign_consent_accepted_at: string | null;
  esign_consent_version: string | null;
  signature_type: "draw" | "type" | null;
  signature_typed_text: string | null;
  signature_font: string | null;
  signature_image_key: string | null;
  signed_name: string | null;
  signed_title: string | null;
  signed_at: string | null;
  signed_ip: string | null;
  signed_user_agent: string | null;
  viewed_at: string | null;
  declined_at: string | null;
  decline_reason: string | null;
  created_at: string;
}

export interface FieldRecord {
  id: string;
  document_id: string;
  signer_id: string;
  type: FieldType;
  label: string | null;
  required: boolean;
  page: number; // 1-indexed
  x: number; // 0..1 fraction from left
  y: number; // 0..1 fraction from top
  width: number; // 0..1 fraction of page width
  height: number; // 0..1 fraction of page height
  value: string | null;
  filled_at: string | null;
}

export interface AuditEventRecord {
  id: string;
  document_id: string;
  signer_id: string | null;
  event_type: AuditEventType;
  actor_name: string | null;
  actor_email: string | null;
  ip_address: string | null;
  user_agent: string | null;
  details: Record<string, unknown>;
  prev_hash: string | null;
  event_hash: string;
  created_at: string;
}

export interface DocumentWithDetails {
  document: DocumentRecord;
  signers: SignerRecord[];
  fields: FieldRecord[];
  audit_events: AuditEventRecord[];
}

export interface FirmaSettingsRecord {
  org_name: string | null;
  owner_email: string | null;
  webhook_url: string | null;
  updated_at: string | null;
}

export const ESIGN_CONSENT_VERSION = "ESIGN-UETA-2026-v1";

export const DEMO_RECEIPT_STORAGE_KEY = "firma_demo_receipts_v1";

export const ESIGN_DISCLOSURE_TEXT =
  "By checking this box and applying your electronic signature, you affirmatively consent under the U.S. Electronic Signatures in Global and National Commerce Act (ESIGN Act, 15 U.S.C. § 7001 et seq.) and the Uniform Electronic Transactions Act (UETA) to receive, review, and execute this document electronically. You acknowledge that your electronic signature has the same legal force and binding effect as a handwritten ink signature. You have the right to decline electronic signing and request a paper copy from the sender, and you will be able to download and retain a complete tamper-evident PDF copy of the executed document and Certificate of Completion.";
