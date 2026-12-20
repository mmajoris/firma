import { Pool } from "pg";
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

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS firma_documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    source_type TEXT NOT NULL DEFAULT 'pdf',
    status TEXT NOT NULL DEFAULT 'pending',
    signing_mode TEXT NOT NULL DEFAULT 'signature_block',
    sequential_signing BOOLEAN NOT NULL DEFAULT FALSE,
    original_pdf_key TEXT NOT NULL,
    original_pdf_sha256 TEXT NOT NULL,
    original_pdf_bytes INTEGER NOT NULL,
    page_count INTEGER NOT NULL DEFAULT 1,
    signed_pdf_key TEXT,
    signed_pdf_sha256 TEXT,
    sender_name TEXT NOT NULL,
    sender_email TEXT,
    webhook_url TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    voided_at TIMESTAMPTZ,
    void_reason TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS firma_signers (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES firma_documents(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT,
    signing_order INTEGER NOT NULL DEFAULT 1,
    token TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending',
    esign_consent_accepted_at TIMESTAMPTZ,
    esign_consent_version TEXT,
    signature_type TEXT,
    signature_typed_text TEXT,
    signature_font TEXT,
    signature_image_key TEXT,
    signed_name TEXT,
    signed_title TEXT,
    signed_at TIMESTAMPTZ,
    signed_ip TEXT,
    signed_user_agent TEXT,
    viewed_at TIMESTAMPTZ,
    declined_at TIMESTAMPTZ,
    decline_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS firma_fields (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES firma_documents(id) ON DELETE CASCADE,
    signer_id TEXT NOT NULL REFERENCES firma_signers(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    label TEXT,
    required BOOLEAN NOT NULL DEFAULT TRUE,
    page INTEGER NOT NULL,
    x DOUBLE PRECISION NOT NULL,
    y DOUBLE PRECISION NOT NULL,
    width DOUBLE PRECISION NOT NULL,
    height DOUBLE PRECISION NOT NULL,
    value TEXT,
    filled_at TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS firma_audit_events (
    seq BIGSERIAL,
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES firma_documents(id) ON DELETE CASCADE,
    signer_id TEXT,
    event_type TEXT NOT NULL,
    actor_name TEXT,
    actor_email TEXT,
    ip_address TEXT,
    user_agent TEXT,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    prev_hash TEXT,
    event_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE firma_audit_events ADD COLUMN IF NOT EXISTS seq BIGSERIAL`,
  `CREATE TABLE IF NOT EXISTS firma_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    org_name TEXT,
    owner_email TEXT,
    webhook_url TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS firma_blobs (
    key TEXT PRIMARY KEY,
    content_type TEXT NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_firma_signers_document_id ON firma_signers(document_id)`,
  `CREATE INDEX IF NOT EXISTS idx_firma_signers_token ON firma_signers(token)`,
  `CREATE INDEX IF NOT EXISTS idx_firma_fields_document_id ON firma_fields(document_id)`,
  `CREATE INDEX IF NOT EXISTS idx_firma_fields_signer_id ON firma_fields(signer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_firma_audit_document_id ON firma_audit_events(document_id)`,
  `CREATE INDEX IF NOT EXISTS idx_firma_audit_document_seq ON firma_audit_events(document_id, seq)`,
  `CREATE INDEX IF NOT EXISTS idx_firma_documents_signed_sha256 ON firma_documents(signed_pdf_sha256)`,
  `CREATE INDEX IF NOT EXISTS idx_firma_documents_original_sha256 ON firma_documents(original_pdf_sha256)`,
];

function toIso(val: unknown): string | null {
  if (val == null) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function mapDoc(row: Record<string, unknown>): DocumentRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    description: row.description == null ? null : String(row.description),
    source_type: row.source_type as DocumentRecord["source_type"],
    status: row.status as DocumentStatus,
    signing_mode: row.signing_mode as DocumentRecord["signing_mode"],
    sequential_signing: Boolean(row.sequential_signing),
    original_pdf_key: String(row.original_pdf_key),
    original_pdf_sha256: String(row.original_pdf_sha256),
    original_pdf_bytes: Number(row.original_pdf_bytes),
    page_count: Number(row.page_count),
    signed_pdf_key: row.signed_pdf_key == null ? null : String(row.signed_pdf_key),
    signed_pdf_sha256: row.signed_pdf_sha256 == null ? null : String(row.signed_pdf_sha256),
    sender_name: String(row.sender_name),
    sender_email: row.sender_email == null ? null : String(row.sender_email),
    webhook_url: row.webhook_url == null ? null : String(row.webhook_url),
    metadata:
      typeof row.metadata === "object" && row.metadata !== null
        ? (row.metadata as Record<string, unknown>)
        : {},
    expires_at: toIso(row.expires_at),
    created_at: toIso(row.created_at)!,
    updated_at: toIso(row.updated_at)!,
    completed_at: toIso(row.completed_at),
    voided_at: toIso(row.voided_at),
    void_reason: row.void_reason == null ? null : String(row.void_reason),
  };
}

function mapSigner(row: Record<string, unknown>): SignerRecord {
  return {
    id: String(row.id),
    document_id: String(row.document_id),
    name: String(row.name),
    email: String(row.email),
    role: row.role == null ? null : String(row.role),
    signing_order: Number(row.signing_order),
    token: String(row.token),
    status: row.status as SignerRecord["status"],
    esign_consent_accepted_at: toIso(row.esign_consent_accepted_at),
    esign_consent_version:
      row.esign_consent_version == null ? null : String(row.esign_consent_version),
    signature_type: (row.signature_type as SignerRecord["signature_type"]) ?? null,
    signature_typed_text:
      row.signature_typed_text == null ? null : String(row.signature_typed_text),
    signature_font: row.signature_font == null ? null : String(row.signature_font),
    signature_image_key:
      row.signature_image_key == null ? null : String(row.signature_image_key),
    signed_name: row.signed_name == null ? null : String(row.signed_name),
    signed_title: row.signed_title == null ? null : String(row.signed_title),
    signed_at: toIso(row.signed_at),
    signed_ip: row.signed_ip == null ? null : String(row.signed_ip),
    signed_user_agent:
      row.signed_user_agent == null ? null : String(row.signed_user_agent),
    viewed_at: toIso(row.viewed_at),
    declined_at: toIso(row.declined_at),
    decline_reason: row.decline_reason == null ? null : String(row.decline_reason),
    created_at: toIso(row.created_at)!,
  };
}

function mapField(row: Record<string, unknown>): FieldRecord {
  return {
    id: String(row.id),
    document_id: String(row.document_id),
    signer_id: String(row.signer_id),
    type: row.type as FieldRecord["type"],
    label: row.label == null ? null : String(row.label),
    required: Boolean(row.required),
    page: Number(row.page),
    x: Number(row.x),
    y: Number(row.y),
    width: Number(row.width),
    height: Number(row.height),
    value: row.value == null ? null : String(row.value),
    filled_at: toIso(row.filled_at),
  };
}

function mapEvent(row: Record<string, unknown>): AuditEventRecord {
  return {
    id: String(row.id),
    document_id: String(row.document_id),
    signer_id: row.signer_id == null ? null : String(row.signer_id),
    event_type: row.event_type as AuditEventRecord["event_type"],
    actor_name: row.actor_name == null ? null : String(row.actor_name),
    actor_email: row.actor_email == null ? null : String(row.actor_email),
    ip_address: row.ip_address == null ? null : String(row.ip_address),
    user_agent: row.user_agent == null ? null : String(row.user_agent),
    details:
      typeof row.details === "object" && row.details !== null
        ? (row.details as Record<string, unknown>)
        : {},
    prev_hash: row.prev_hash == null ? null : String(row.prev_hash),
    event_hash: String(row.event_hash),
    created_at: toIso(row.created_at)!,
  };
}

const ALLOWED_DOC_UPDATE_COLS = new Set([
  "status",
  "signed_pdf_key",
  "signed_pdf_sha256",
  "completed_at",
  "voided_at",
  "void_reason",
  "updated_at",
]);

const ALLOWED_SIGNER_UPDATE_COLS = new Set([
  "status",
  "esign_consent_accepted_at",
  "esign_consent_version",
  "signature_type",
  "signature_typed_text",
  "signature_font",
  "signature_image_key",
  "signed_name",
  "signed_title",
  "signed_at",
  "signed_ip",
  "signed_user_agent",
  "viewed_at",
  "declined_at",
  "decline_reason",
]);

function resolvePgSslOption(connectionString: string): { rejectUnauthorized: boolean } | undefined {
  try {
    const u = new URL(connectionString);
    const sslMode = (u.searchParams.get("sslmode") || process.env.PGSSLMODE || "").toLowerCase();
    if (sslMode === "disable") return undefined;
    if (sslMode === "verify-full" || sslMode === "verify-ca") {
      return { rejectUnauthorized: true };
    }
    if (sslMode === "require" || sslMode === "prefer" || sslMode === "no-verify") {
      return { rejectUnauthorized: false };
    }
    const host = u.hostname.toLowerCase();
    // Localhost, IPv4/IPv6 loopback, or single-label Docker service hostnames (e.g. "postgres", "db")
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.endsWith(".local") ||
      !host.includes(".")
    ) {
      return undefined;
    }
  } catch {
    if (connectionString.includes("localhost") || connectionString.includes("127.0.0.1")) {
      return undefined;
    }
  }
  return { rejectUnauthorized: false };
}

export class PostgresFirmaDatabase implements FirmaDatabase {
  private pool: Pool;
  private initialized: Promise<void> | null = null;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 5,
      ssl: resolvePgSslOption(connectionString),
    });
  }

  private async ensureSchema(): Promise<void> {
    if (!this.initialized) {
      this.initialized = (async () => {
        // Fast path: 1 check instead of running DDL statements on every serverless cold start
        const check = await this.pool.query(
          "SELECT to_regclass('public.firma_settings') AS settings_tbl, to_regclass('public.firma_audit_events') AS audit_tbl, to_regclass('public.firma_blobs') AS blobs_tbl"
        );
        if (check.rows[0]?.settings_tbl && check.rows[0]?.audit_tbl && check.rows[0]?.blobs_tbl) {
          return;
        }
        const client = await this.pool.connect();
        try {
          await client.query("BEGIN");
          await client.query("SELECT pg_advisory_xact_lock(7461923)");
          for (const stmt of SCHEMA_STATEMENTS) {
            await client.query(stmt);
          }
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      })().catch((err) => {
        this.initialized = null;
        throw err;
      });
    }
    return this.initialized;
  }

  async createDocumentBundle(params: {
    document: DocumentRecord;
    signers: SignerRecord[];
    fields: FieldRecord[];
    initialEvent: Omit<AuditEventRecord, "prev_hash" | "event_hash">;
  }): Promise<DocumentWithDetails> {
    await this.ensureSchema();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const d = params.document;
      await client.query(
        `INSERT INTO firma_documents (
          id, title, description, source_type, status, signing_mode, sequential_signing,
          original_pdf_key, original_pdf_sha256, original_pdf_bytes, page_count,
          signed_pdf_key, signed_pdf_sha256, sender_name, sender_email, webhook_url,
          metadata, expires_at, created_at, updated_at, completed_at, voided_at, void_reason
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19,$20,$21,$22,$23
        )`,
        [
          d.id,
          d.title,
          d.description,
          d.source_type,
          d.status,
          d.signing_mode,
          d.sequential_signing,
          d.original_pdf_key,
          d.original_pdf_sha256,
          d.original_pdf_bytes,
          d.page_count,
          d.signed_pdf_key,
          d.signed_pdf_sha256,
          d.sender_name,
          d.sender_email,
          d.webhook_url,
          JSON.stringify(d.metadata || {}),
          d.expires_at,
          d.created_at,
          d.updated_at,
          d.completed_at,
          d.voided_at,
          d.void_reason,
        ]
      );

      for (const s of params.signers) {
        await client.query(
          `INSERT INTO firma_signers (
            id, document_id, name, email, role, signing_order, token, status, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            s.id,
            s.document_id,
            s.name,
            s.email,
            s.role,
            s.signing_order,
            s.token,
            s.status,
            s.created_at,
          ]
        );
      }

      for (const f of params.fields) {
        await client.query(
          `INSERT INTO firma_fields (
            id, document_id, signer_id, type, label, required, page, x, y, width, height, value, filled_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            f.id,
            f.document_id,
            f.signer_id,
            f.type,
            f.label,
            f.required,
            f.page,
            f.x,
            f.y,
            f.width,
            f.height,
            f.value,
            f.filled_at,
          ]
        );
      }

      const evtHash = computeAuditEventHash({
        ...params.initialEvent,
        prev_hash: null,
      });
      const firstEvent: AuditEventRecord = {
        ...params.initialEvent,
        prev_hash: null,
        event_hash: evtHash,
      };

      await client.query(
        `INSERT INTO firma_audit_events (
          id, document_id, signer_id, event_type, actor_name, actor_email,
          ip_address, user_agent, details, prev_hash, event_hash, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12)`,
        [
          firstEvent.id,
          firstEvent.document_id,
          firstEvent.signer_id,
          firstEvent.event_type,
          firstEvent.actor_name,
          firstEvent.actor_email,
          firstEvent.ip_address,
          firstEvent.user_agent,
          JSON.stringify(firstEvent.details || {}),
          firstEvent.prev_hash,
          firstEvent.event_hash,
          firstEvent.created_at,
        ]
      );

      await client.query("COMMIT");
      return {
        document: d,
        signers: params.signers,
        fields: params.fields,
        audit_events: [firstEvent],
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async getDocumentWithDetails(documentId: string): Promise<DocumentWithDetails | null> {
    await this.ensureSchema();
    const docRes = await this.pool.query("SELECT * FROM firma_documents WHERE id = $1", [
      documentId,
    ]);
    if (docRes.rows.length === 0) return null;

    const [signersRes, fieldsRes, eventsRes] = await Promise.all([
      this.pool.query(
        "SELECT * FROM firma_signers WHERE document_id = $1 ORDER BY signing_order ASC, created_at ASC",
        [documentId]
      ),
      this.pool.query(
        "SELECT * FROM firma_fields WHERE document_id = $1 ORDER BY page ASC, y ASC, x ASC",
        [documentId]
      ),
      this.pool.query(
        "SELECT * FROM firma_audit_events WHERE document_id = $1 ORDER BY seq ASC",
        [documentId]
      ),
    ]);

    return {
      document: mapDoc(docRes.rows[0]),
      signers: signersRes.rows.map(mapSigner),
      fields: fieldsRes.rows.map(mapField),
      audit_events: eventsRes.rows.map(mapEvent),
    };
  }

  async listDocuments(options?: {
    status?: DocumentStatus;
    limit?: number;
    offset?: number;
  }): Promise<{ documents: DocumentRecord[]; total: number }> {
    await this.ensureSchema();
    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);
    const offset = Math.max(options?.offset ?? 0, 0);

    if (options?.status) {
      const [rowsRes, countRes] = await Promise.all([
        this.pool.query(
          "SELECT * FROM firma_documents WHERE status = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3",
          [options.status, limit, offset]
        ),
        this.pool.query("SELECT COUNT(*)::int AS total FROM firma_documents WHERE status = $1", [
          options.status,
        ]),
      ]);
      return {
        documents: rowsRes.rows.map(mapDoc),
        total: Number(countRes.rows[0]?.total ?? 0),
      };
    }

    const [rowsRes, countRes] = await Promise.all([
      this.pool.query(
        "SELECT * FROM firma_documents ORDER BY created_at DESC LIMIT $1 OFFSET $2",
        [limit, offset]
      ),
      this.pool.query("SELECT COUNT(*)::int AS total FROM firma_documents"),
    ]);
    return {
      documents: rowsRes.rows.map(mapDoc),
      total: Number(countRes.rows[0]?.total ?? 0),
    };
  }

  async listDocumentsWithDetails(options?: {
    status?: DocumentStatus;
    limit?: number;
    offset?: number;
  }): Promise<{ documents: DocumentWithDetails[]; total: number }> {
    const { documents, total } = await this.listDocuments(options);
    if (documents.length === 0) {
      return { documents: [], total };
    }
    const ids = documents.map((d) => d.id);
    const [signersRes, fieldsRes, eventsRes] = await Promise.all([
      this.pool.query(
        "SELECT * FROM firma_signers WHERE document_id = ANY($1::text[]) ORDER BY signing_order ASC, created_at ASC",
        [ids]
      ),
      this.pool.query(
        "SELECT * FROM firma_fields WHERE document_id = ANY($1::text[]) ORDER BY page ASC, y ASC, x ASC",
        [ids]
      ),
      this.pool.query(
        "SELECT * FROM firma_audit_events WHERE document_id = ANY($1::text[]) ORDER BY seq ASC",
        [ids]
      ),
    ]);

    const signersByDoc = new Map<string, SignerRecord[]>();
    for (const r of signersRes.rows) {
      const s = mapSigner(r);
      const list = signersByDoc.get(s.document_id) ?? [];
      list.push(s);
      signersByDoc.set(s.document_id, list);
    }
    const fieldsByDoc = new Map<string, FieldRecord[]>();
    for (const r of fieldsRes.rows) {
      const f = mapField(r);
      const list = fieldsByDoc.get(f.document_id) ?? [];
      list.push(f);
      fieldsByDoc.set(f.document_id, list);
    }
    const eventsByDoc = new Map<string, AuditEventRecord[]>();
    for (const r of eventsRes.rows) {
      const e = mapEvent(r);
      const list = eventsByDoc.get(e.document_id) ?? [];
      list.push(e);
      eventsByDoc.set(e.document_id, list);
    }

    return {
      total,
      documents: documents.map((doc) => ({
        document: doc,
        signers: signersByDoc.get(doc.id) ?? [],
        fields: fieldsByDoc.get(doc.id) ?? [],
        audit_events: eventsByDoc.get(doc.id) ?? [],
      })),
    };
  }

  async getSignerByToken(token: string) {
    await this.ensureSchema();
    const sRes = await this.pool.query("SELECT * FROM firma_signers WHERE token = $1", [token]);
    if (sRes.rows.length === 0) return null;
    const signer = mapSigner(sRes.rows[0]);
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
    await this.ensureSchema();
    const clean = sha256.trim().toLowerCase();
    const res = await this.pool.query(
      "SELECT id FROM firma_documents WHERE LOWER(signed_pdf_sha256) = $1 OR LOWER(original_pdf_sha256) = $1 LIMIT 1",
      [clean]
    );
    if (res.rows.length === 0) return null;
    return this.getDocumentWithDetails(String(res.rows[0].id));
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
    await this.ensureSchema();
    const entries = Object.entries({ ...patch, updated_at: patch.updated_at ?? new Date().toISOString() }).filter(
      ([k, v]) => v !== undefined && ALLOWED_DOC_UPDATE_COLS.has(k)
    );
    if (entries.length === 0) return null;
    const sets = entries.map(([k], idx) => `${k} = $${idx + 2}`);
    const values = [documentId, ...entries.map(([, v]) => v)];
    const res = await this.pool.query(
      `UPDATE firma_documents SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      values
    );
    return res.rows[0] ? mapDoc(res.rows[0]) : null;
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
    await this.ensureSchema();
    const entries = Object.entries(patch).filter(
      ([k, v]) => v !== undefined && ALLOWED_SIGNER_UPDATE_COLS.has(k)
    );
    if (entries.length === 0) return null;
    const sets = entries.map(([k], idx) => `${k} = $${idx + 2}`);
    const values = [signerId, ...entries.map(([, v]) => v)];
    const res = await this.pool.query(
      `UPDATE firma_signers SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      values
    );
    return res.rows[0] ? mapSigner(res.rows[0]) : null;
  }

  async updateFields(
    updates: Array<{ id: string; value: string | null; filled_at: string | null }>
  ): Promise<void> {
    await this.ensureSchema();
    for (const u of updates) {
      await this.pool.query(
        "UPDATE firma_fields SET value = $2, filled_at = $3 WHERE id = $1",
        [u.id, u.value, u.filled_at]
      );
    }
  }

  async appendAuditEvent(input: AppendAuditEventInput): Promise<AuditEventRecord> {
    await this.ensureSchema();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM firma_documents WHERE id = $1 FOR UPDATE", [
        input.document_id,
      ]);
      const lastRes = await client.query(
        "SELECT event_hash FROM firma_audit_events WHERE document_id = $1 ORDER BY seq DESC LIMIT 1",
        [input.document_id]
      );
      const prevHash = lastRes.rows[0] ? String(lastRes.rows[0].event_hash) : null;
      const id = generateId("evt");
      const createdAt = new Date().toISOString();
      const base = {
        id,
        document_id: input.document_id,
        signer_id: input.signer_id ?? null,
        event_type: input.event_type,
        actor_name: input.actor_name ?? null,
        actor_email: input.actor_email ?? null,
        ip_address: input.ip_address ?? null,
        user_agent: input.user_agent ?? null,
        details: input.details ?? {},
        prev_hash: prevHash,
        created_at: createdAt,
      };
      const eventHash = computeAuditEventHash(base);
      const record: AuditEventRecord = { ...base, event_hash: eventHash };

      await client.query(
        `INSERT INTO firma_audit_events (
          id, document_id, signer_id, event_type, actor_name, actor_email,
          ip_address, user_agent, details, prev_hash, event_hash, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12)`,
        [
          record.id,
          record.document_id,
          record.signer_id,
          record.event_type,
          record.actor_name,
          record.actor_email,
          record.ip_address,
          record.user_agent,
          JSON.stringify(record.details),
          record.prev_hash,
          record.event_hash,
          record.created_at,
        ]
      );
      await client.query("COMMIT");
      return record;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async getAuditEvents(documentId: string): Promise<AuditEventRecord[]> {
    await this.ensureSchema();
    const res = await this.pool.query(
      "SELECT * FROM firma_audit_events WHERE document_id = $1 ORDER BY seq ASC",
      [documentId]
    );
    return res.rows.map(mapEvent);
  }

  async getSettings(): Promise<FirmaSettingsRecord> {
    await this.ensureSchema();
    const res = await this.pool.query("SELECT * FROM firma_settings WHERE id = 1");
    const row = res.rows[0];
    if (!row) {
      return { org_name: null, owner_email: null, webhook_url: null, updated_at: null };
    }
    return {
      org_name: row.org_name == null ? null : String(row.org_name),
      owner_email: row.owner_email == null ? null : String(row.owner_email),
      webhook_url: row.webhook_url == null ? null : String(row.webhook_url),
      updated_at: toIso(row.updated_at),
    };
  }

  async updateSettings(
    patch: Partial<Pick<FirmaSettingsRecord, "org_name" | "owner_email" | "webhook_url">>
  ): Promise<FirmaSettingsRecord> {
    await this.ensureSchema();
    const current = await this.getSettings();
    const next = {
      org_name: patch.org_name !== undefined ? patch.org_name : current.org_name,
      owner_email: patch.owner_email !== undefined ? patch.owner_email : current.owner_email,
      webhook_url: patch.webhook_url !== undefined ? patch.webhook_url : current.webhook_url,
    };
    const now = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO firma_settings (id, org_name, owner_email, webhook_url, updated_at)
       VALUES (1, $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET
         org_name = EXCLUDED.org_name,
         owner_email = EXCLUDED.owner_email,
         webhook_url = EXCLUDED.webhook_url,
         updated_at = EXCLUDED.updated_at`,
      [next.org_name, next.owner_email, next.webhook_url, now]
    );
    return { ...next, updated_at: now };
  }

  async saveBlob(key: string, data: Buffer, contentType: string): Promise<void> {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO firma_blobs (key, content_type, data)
       VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET
         content_type = EXCLUDED.content_type,
         data = EXCLUDED.data`,
      [key, contentType, data]
    );
  }

  async readBlob(key: string): Promise<Buffer | null> {
    await this.ensureSchema();
    const res = await this.pool.query("SELECT data FROM firma_blobs WHERE key = $1", [key]);
    if (res.rows.length === 0 || !res.rows[0]?.data) return null;
    return Buffer.isBuffer(res.rows[0].data)
      ? res.rows[0].data
      : Buffer.from(res.rows[0].data);
  }
}
