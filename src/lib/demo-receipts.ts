import { DEMO_RECEIPT_STORAGE_KEY } from "./types";

export interface DemoVerificationRecord {
  verified: boolean;
  matched_by: "document_id" | "signed_pdf_sha256" | "original_pdf_sha256" | null;
  hash_matches_signed_pdf: boolean | null;
  demo?: boolean;
  sandbox?: boolean;
  audit_chain?: {
    valid: boolean;
    count: number;
  };
  document: {
    id: string;
    title: string;
    status: string;
    sender_name: string;
    page_count: number;
    original_pdf_sha256: string;
    signed_pdf_sha256: string | null;
    created_at: string;
    completed_at: string | null;
    signers: Array<{
      name: string;
      role: string | null;
      status: string;
      signed_at: string | null;
      esign_consent_version: string | null;
      esign_consent_accepted_at: string | null;
    }>;
    audit_events: Array<{
      id: string;
      event_type: string;
      actor_name: string | null;
      created_at: string;
      event_hash: string;
    }>;
  } | null;
}

export function isDemoDocumentId(id?: string | null): boolean {
  return Boolean(id && id.trim().startsWith("doc_demo_"));
}

export function isSandboxDocumentId(id?: string | null): boolean {
  return Boolean(id && id.trim().startsWith("doc_sbx_"));
}

function readList(storage: Storage): DemoVerificationRecord[] {
  try {
    const raw = storage.getItem(DEMO_RECEIPT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DemoVerificationRecord[]) : [];
  } catch {
    return [];
  }
}

/**
 * Persists a stateless demo or sandbox verification receipt in localStorage
 * (shared across tabs in the same browser) with sessionStorage fallback.
 */
export function saveLocalDemoReceipt(record: DemoVerificationRecord): void {
  if (typeof window === "undefined" || !record.document) return;
  const docId = record.document.id;
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      const existing = readList(storage);
      const next = [record, ...existing.filter((r) => r.document?.id !== docId)].slice(0, 20);
      storage.setItem(DEMO_RECEIPT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota / privacy mode errors
    }
  }
}

export function lookupLocalDemoReceipt(params: {
  id?: string;
  sha256?: string;
}): DemoVerificationRecord | null {
  if (typeof window === "undefined") return null;
  const needleId = params.id?.trim();
  const needleSha = params.sha256?.trim().toLowerCase();

  for (const storage of [window.localStorage, window.sessionStorage]) {
    const receipts = readList(storage);
    for (const r of receipts) {
      if (!r.document) continue;
      if (needleSha) {
        if (r.document.signed_pdf_sha256?.toLowerCase() === needleSha) {
          return {
            ...r,
            matched_by: "signed_pdf_sha256",
            hash_matches_signed_pdf: true,
            demo: r.demo ?? !r.sandbox,
          };
        }
        if (r.document.original_pdf_sha256.toLowerCase() === needleSha) {
          return {
            ...r,
            matched_by: "original_pdf_sha256",
            hash_matches_signed_pdf: false,
            demo: r.demo ?? !r.sandbox,
          };
        }
      }
      if (needleId && r.document.id === needleId) {
        return {
          ...r,
          matched_by: "document_id",
          hash_matches_signed_pdf: null,
          demo: r.demo ?? !r.sandbox,
        };
      }
    }
  }
  return null;
}
