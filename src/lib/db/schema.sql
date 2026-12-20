-- Firma PostgreSQL Schema (compatible with Neon, Vercel Postgres, Supabase, and standard PostgreSQL)

CREATE TABLE IF NOT EXISTS firma_documents (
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
);

CREATE TABLE IF NOT EXISTS firma_signers (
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
);

CREATE TABLE IF NOT EXISTS firma_fields (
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
);

CREATE TABLE IF NOT EXISTS firma_audit_events (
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
);

CREATE TABLE IF NOT EXISTS firma_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  org_name TEXT,
  owner_email TEXT,
  webhook_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS firma_blobs (
  key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_firma_signers_document_id ON firma_signers(document_id);
CREATE INDEX IF NOT EXISTS idx_firma_signers_token ON firma_signers(token);
CREATE INDEX IF NOT EXISTS idx_firma_fields_document_id ON firma_fields(document_id);
CREATE INDEX IF NOT EXISTS idx_firma_fields_signer_id ON firma_fields(signer_id);
CREATE INDEX IF NOT EXISTS idx_firma_audit_document_id ON firma_audit_events(document_id);
CREATE INDEX IF NOT EXISTS idx_firma_audit_document_seq ON firma_audit_events(document_id, seq);
CREATE INDEX IF NOT EXISTS idx_firma_documents_signed_sha256 ON firma_documents(signed_pdf_sha256);
CREATE INDEX IF NOT EXISTS idx_firma_documents_original_sha256 ON firma_documents(original_pdf_sha256);
