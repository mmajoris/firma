import fs from "node:fs/promises";
import path from "node:path";
import { computeAuditEventHash, generateId } from "../crypto";
import type {
  AuditEventRecord,
  DocumentRecord,
  DocumentStatus,
  DocumentWithDetails,
  FieldRecord,
  FirmaSettingsRecord,
  SignerRecord,
} from "../types";
import type { AppendAuditEventInput, FirmaDatabase } from "./interface";

interface LocalStoreData {
  documents: Record<string, DocumentRecord>;
  signers: Record<string, SignerRecord>;
  fields: Record<string, FieldRecord>;
  audit_events: AuditEventRecord[];
  settings?: FirmaSettingsRecord;
}

export class LocalFirmaDatabase implements FirmaDatabase {
  private filePath: string;
  private lock: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.filePath = path.resolve(process.cwd(), dataDir, "db.json");
  }

  private async runLocked<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.lock;
    this.lock = new Promise<void>((r) => {
      release = r;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private async readStore(): Promise<LocalStoreData> {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      return JSON.parse(raw) as LocalStoreData;
    } catch {
      return { documents: {}, signers: {}, fields: {}, audit_events: [] };
    }
  }

  private async writeStore(data: LocalStoreData): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp.${process.pid}.${Date.now()}`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
    await fs.rename(tmp, this.filePath);
  }

  async createDocumentBundle(params: {
    document: DocumentRecord;
    signers: SignerRecord[];
    fields: FieldRecord[];
    initialEvent: Omit<AuditEventRecord, "prev_hash" | "event_hash">;
  }): Promise<DocumentWithDetails> {
    return this.runLocked(async () => {
      const store = await this.readStore();
      store.documents[params.document.id] = params.document;
      for (const s of params.signers) store.signers[s.id] = s;
      for (const f of params.fields) store.fields[f.id] = f;
      const evtHash = computeAuditEventHash({
        ...params.initialEvent,
        prev_hash: null,
      });
      const firstEvent: AuditEventRecord = {
        ...params.initialEvent,
        prev_hash: null,
        event_hash: evtHash,
      };
      store.audit_events.push(firstEvent);
      await this.writeStore(store);
      return {
        document: params.document,
        signers: params.signers,
        fields: params.fields,
        audit_events: [firstEvent],
      };
    });
  }

  async getDocumentWithDetails(documentId: string): Promise<DocumentWithDetails | null> {
    const store = await this.readStore();
    const doc = store.documents[documentId];
    if (!doc) return null;
    const signers = Object.values(store.signers)
      .filter((s) => s.document_id === documentId)
      .sort((a, b) => a.signing_order - b.signing_order || a.created_at.localeCompare(b.created_at));
    const fields = Object.values(store.fields)
      .filter((f) => f.document_id === documentId)
      .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
    const audit_events = store.audit_events
      .filter((e) => e.document_id === documentId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    return { document: doc, signers, fields, audit_events };
  }

  async listDocuments(options?: {
    status?: DocumentStatus;
    limit?: number;
    offset?: number;
  }): Promise<{ documents: DocumentRecord[]; total: number }> {
    const store = await this.readStore();
    let docs = Object.values(store.documents).sort((a, b) =>
      b.created_at.localeCompare(a.created_at)
    );
    if (options?.status) {
      docs = docs.filter((d) => d.status === options.status);
    }
    const total = docs.length;
    const offset = Math.max(options?.offset ?? 0, 0);
    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);
    return { documents: docs.slice(offset, offset + limit), total };
  }

  async getSignerByToken(token: string) {
    const store = await this.readStore();
    const signer = Object.values(store.signers).find((s) => s.token === token);
    if (!signer) return null;
    const details = await this.getDocumentWithDetails(signer.document_id);
    if (!details) return null;
    return {
      signer,
      document: details.document,
      signers: details.signers,
      fields: details.fields,
    };
  }

  async findDocumentByHash(sha256: string): Promise<DocumentWithDetails | null> {
    const store = await this.readStore();
    const clean = sha256.trim().toLowerCase();
    const doc = Object.values(store.documents).find(
      (d) =>
        d.signed_pdf_sha256?.toLowerCase() === clean ||
        d.original_pdf_sha256.toLowerCase() === clean
    );
    if (!doc) return null;
    return this.getDocumentWithDetails(doc.id);
  }

  async updateDocument(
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
  ): Promise<DocumentRecord | null> {
    return this.runLocked(async () => {
      const store = await this.readStore();
      const existing = store.documents[documentId];
      if (!existing) return null;
      const updated: DocumentRecord = {
        ...existing,
        ...patch,
        updated_at: patch.updated_at ?? new Date().toISOString(),
      };
      store.documents[documentId] = updated;
      await this.writeStore(store);
      return updated;
    });
  }

  async updateSigner(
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
  ): Promise<SignerRecord | null> {
    return this.runLocked(async () => {
      const store = await this.readStore();
      const existing = store.signers[signerId];
      if (!existing) return null;
      const updated: SignerRecord = { ...existing, ...patch };
      store.signers[signerId] = updated;
      await this.writeStore(store);
      return updated;
    });
  }

  async updateFields(
    updates: Array<{ id: string; value: string | null; filled_at: string | null }>
  ): Promise<void> {
    return this.runLocked(async () => {
      const store = await this.readStore();
      for (const u of updates) {
        if (store.fields[u.id]) {
          store.fields[u.id] = {
            ...store.fields[u.id],
            value: u.value,
            filled_at: u.filled_at,
          };
        }
      }
      await this.writeStore(store);
    });
  }

  async appendAuditEvent(input: AppendAuditEventInput): Promise<AuditEventRecord> {
    return this.runLocked(async () => {
      const store = await this.readStore();
      const docEvents = store.audit_events.filter((e) => e.document_id === input.document_id);
      const prevHash = docEvents.length > 0 ? docEvents[docEvents.length - 1].event_hash : null;
      const base = {
        id: generateId("evt"),
        document_id: input.document_id,
        signer_id: input.signer_id ?? null,
        event_type: input.event_type,
        actor_name: input.actor_name ?? null,
        actor_email: input.actor_email ?? null,
        ip_address: input.ip_address ?? null,
        user_agent: input.user_agent ?? null,
        details: input.details ?? {},
        prev_hash: prevHash,
        created_at: new Date().toISOString(),
      };
      const record: AuditEventRecord = {
        ...base,
        event_hash: computeAuditEventHash(base),
      };
      store.audit_events.push(record);
      await this.writeStore(store);
      return record;
    });
  }

  async getAuditEvents(documentId: string): Promise<AuditEventRecord[]> {
    const store = await this.readStore();
    return store.audit_events
      .filter((e) => e.document_id === documentId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async getSettings(): Promise<FirmaSettingsRecord> {
    const store = await this.readStore();
    return (
      store.settings || {
        org_name: null,
        owner_email: null,
        webhook_url: null,
        updated_at: null,
      }
    );
  }

  async updateSettings(
    patch: Partial<Pick<FirmaSettingsRecord, "org_name" | "owner_email" | "webhook_url">>
  ): Promise<FirmaSettingsRecord> {
    return this.runLocked(async () => {
      const store = await this.readStore();
      const current = store.settings || {
        org_name: null,
        owner_email: null,
        webhook_url: null,
        updated_at: null,
      };
      const updated: FirmaSettingsRecord = {
        org_name: patch.org_name !== undefined ? patch.org_name : current.org_name,
        owner_email: patch.owner_email !== undefined ? patch.owner_email : current.owner_email,
        webhook_url: patch.webhook_url !== undefined ? patch.webhook_url : current.webhook_url,
        updated_at: new Date().toISOString(),
      };
      store.settings = updated;
      await this.writeStore(store);
      return updated;
    });
  }
}
