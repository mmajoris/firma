import type {
  AuditEventRecord,
  AuditEventType,
  DocumentRecord,
  DocumentStatus,
  DocumentWithDetails,
  FieldRecord,
  FirmaSettingsRecord,
  SignerRecord,
} from "../types";

export interface AppendAuditEventInput {
  document_id: string;
  signer_id?: string | null;
  event_type: AuditEventType;
  actor_name?: string | null;
  actor_email?: string | null;
  ip_address?: string | null;
  user_agent?: string | null;
  details?: Record<string, unknown>;
}

export interface FirmaDatabase {
  createDocumentBundle(params: {
    document: DocumentRecord;
    signers: SignerRecord[];
    fields: FieldRecord[];
    initialEvent: Omit<AuditEventRecord, "prev_hash" | "event_hash">;
  }): Promise<DocumentWithDetails>;

  getDocumentWithDetails(documentId: string): Promise<DocumentWithDetails | null>;

  listDocuments(options?: {
    status?: DocumentStatus;
    limit?: number;
    offset?: number;
  }): Promise<{ documents: DocumentRecord[]; total: number }>;

  listDocumentsWithDetails?(options?: {
    status?: DocumentStatus;
    limit?: number;
    offset?: number;
  }): Promise<{ documents: DocumentWithDetails[]; total: number }>;

  getSignerByToken(token: string): Promise<{
    signer: SignerRecord;
    document: DocumentRecord;
    signers: SignerRecord[];
    fields: FieldRecord[];
  } | null>;

  findDocumentByHash(sha256: string): Promise<DocumentWithDetails | null>;

  updateDocument(
    documentId: string,
    patch: Partial<
      Pick<
        DocumentRecord,
        | "status"
        | "signed_pdf_key"
        | "signed_pdf_sha256"
        | "completed_at"
        | "voided_at"
        | "void_reason"
        | "updated_at"
      >
    >
  ): Promise<DocumentRecord | null>;

  updateSigner(
    signerId: string,
    patch: Partial<
      Pick<
        SignerRecord,
        | "status"
        | "esign_consent_accepted_at"
        | "esign_consent_version"
        | "signature_type"
        | "signature_typed_text"
        | "signature_font"
        | "signature_image_key"
        | "signed_name"
        | "signed_title"
        | "signed_at"
        | "signed_ip"
        | "signed_user_agent"
        | "viewed_at"
        | "declined_at"
        | "decline_reason"
      >
    >
  ): Promise<SignerRecord | null>;

  updateFields(
    updates: Array<{ id: string; value: string | null; filled_at: string | null }>
  ): Promise<void>;

  appendAuditEvent(input: AppendAuditEventInput): Promise<AuditEventRecord>;

  getAuditEvents(documentId: string): Promise<AuditEventRecord[]>;

  getSettings(): Promise<FirmaSettingsRecord>;

  updateSettings(
    patch: Partial<Pick<FirmaSettingsRecord, "org_name" | "owner_email" | "webhook_url">>
  ): Promise<FirmaSettingsRecord>;

  saveBlob?(key: string, data: Buffer, contentType: string): Promise<void>;

  readBlob?(key: string): Promise<Buffer | null>;
}
