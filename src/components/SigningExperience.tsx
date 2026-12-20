"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  FileText,
  Lock,
  Loader2,
  ShieldCheck,
  Sparkles,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  saveLocalDemoReceipt,
  type DemoVerificationRecord,
} from "@/lib/demo-receipts";
import type { FieldRecord } from "@/lib/types";
import { PdfViewer } from "./PdfViewer";
import { SignaturePad, type SignatureOutput } from "./SignaturePad";

interface SignerSessionData {
  sandbox?: boolean;
  document: {
    id: string;
    title: string;
    description: string | null;
    status: string;
    signing_mode: "signature_block" | "placed_fields";
    sequential_signing: boolean;
    page_count: number;
    sender_name: string;
    original_pdf_sha256: string;
    signed_pdf_sha256: string | null;
    expires_at: string | null;
    created_at: string;
    completed_at: string | null;
    void_reason: string | null;
  };
  signer: {
    id: string;
    name: string;
    email: string;
    role: string | null;
    signing_order: number;
    status: string;
    signed_at: string | null;
    signed_name: string | null;
    signed_title: string | null;
    declined_at: string | null;
    decline_reason: string | null;
  };
  other_signers: Array<{
    id: string;
    name: string;
    role: string | null;
    signing_order: number;
    status: string;
    signed_at: string | null;
    is_current: boolean;
  }>;
  fields: FieldRecord[];
  esign_disclosure: {
    version: string;
    text: string;
  };
}

export function SigningExperience({ token }: { token: string }) {
  const [session, setSession] = useState<SignerSessionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundError, setNotFoundError] = useState<string | null>(null);

  // Viewer state
  const [zoom, setZoom] = useState(1.05);
  const [renderedPages, setRenderedPages] = useState<number>(1);
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);

  // Signing form state
  const [signedName, setSignedName] = useState("");
  const [signedTitle, setSignedTitle] = useState("");
  const [signature, setSignature] = useState<SignatureOutput | null>(null);
  const [esignConsent, setEsignConsent] = useState(false);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Decline modal
  const [showDeclineModal, setShowDeclineModal] = useState(false);
  const [declineReason, setDeclineReason] = useState("");
  const [declining, setDeclining] = useState(false);

  // Client-held blob URL for stateless sandbox completions (survives serverless instance switches)
  const [sandboxCompletedPdf, setSandboxCompletedPdf] = useState<{
    blobUrl: string;
    filename: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (sandboxCompletedPdf?.blobUrl) {
        URL.revokeObjectURL(sandboxCompletedPdf.blobUrl);
      }
    };
  }, [sandboxCompletedPdf]);

  const signPanelRef = useRef<HTMLDivElement | null>(null);

  const loadSession = useCallback(
    async (peek = false) => {
      try {
        const res = await fetch(`/api/sign/${encodeURIComponent(token)}${peek ? "?peek=1" : ""}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setNotFoundError(data.error || "This signing link is invalid or unavailable.");
          setLoading(false);
          return;
        }
        const data = (await res.json()) as SignerSessionData;
        setSession(data);
        setSignedName((prev) => prev || data.signer.name);
        setSignedTitle((prev) => prev || data.signer.role || "");

        // Pre-populate date fields with today's UTC date
        const today = new Date().toLocaleDateString("en-US", {
          year: "numeric",
          month: "short",
          day: "numeric",
        });
        const initialFieldVals: Record<string, string> = {};
        for (const f of data.fields) {
          if (f.value) {
            initialFieldVals[f.id] = f.value;
          } else if (f.type === "date") {
            initialFieldVals[f.id] = today;
          } else if (f.type === "initials") {
            const initials = data.signer.name
              .split(/\s+/)
              .map((w) => w[0]?.toUpperCase() || "")
              .join("")
              .slice(0, 4);
            initialFieldVals[f.id] = initials;
          }
        }
        setFieldValues((prev) => ({ ...initialFieldVals, ...prev }));
        setLoading(false);
      } catch {
        setNotFoundError("Network error while loading signing session.");
        setLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    loadSession(false);
  }, [loadSession]);

  const handleSignatureChange = useCallback((sig: SignatureOutput | null) => {
    setSignature(sig);
  }, []);

  const handleFieldChange = useCallback((fieldId: string, value: string) => {
    setFieldValues((prev) => ({ ...prev, [fieldId]: value }));
  }, []);

  const canSign = useMemo(() => {
    if (!session) return false;
    return (
      (session.document.status === "pending" || session.document.status === "in_progress") &&
      (session.signer.status === "pending" || session.signer.status === "viewed")
    );
  }, [session]);

  const missingRequiredFields = useMemo(() => {
    if (!session || session.document.signing_mode !== "placed_fields") return [];
    return session.fields.filter((f) => {
      if (!f.required) return false;
      if (f.type === "signature") return !signature;
      const v = fieldValues[f.id] || "";
      if (f.type === "checkbox") return v !== "true";
      return !v.trim();
    });
  }, [session, signature, fieldValues]);

  const jumpToNextField = () => {
    if (missingRequiredFields.length === 0) {
      signPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const next = missingRequiredFields[0];
    setActiveFieldId(next.id);
    const el = document.getElementById(`field-${next.id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const handleSignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!signature) {
      setSubmitError("Please create your signature (type or draw) before signing.");
      return;
    }
    if (!signedName.trim()) {
      setSubmitError("Please enter your full legal name.");
      return;
    }
    if (!esignConsent) {
      setSubmitError("Please review and check the Electronic Signature Disclosure box.");
      return;
    }
    if (missingRequiredFields.length > 0) {
      jumpToNextField();
      setSubmitError(
        `Please complete ${missingRequiredFields.length} remaining required field(s) on the document.`
      );
      return;
    }

    setSubmitting(true);
    try {
      const formattedFields: Record<string, { value: string | null }> = {};
      if (session?.fields) {
        for (const f of session.fields) {
          formattedFields[f.id] = { value: fieldValues[f.id] ?? null };
        }
      }

      const res = await fetch(`/api/sign/${encodeURIComponent(token)}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          esign_consent: true,
          signed_name: signedName.trim(),
          signed_title: signedTitle.trim() || undefined,
          signature_type: signature.signature_type,
          signature_typed_text: signature.signature_typed_text,
          signature_font: signature.signature_font,
          signature_png_base64: signature.signature_png_base64,
          field_values: formattedFields,
        }),
      });

      const data = (await res.json()) as {
        error?: string;
        sandbox?: boolean;
        document_completed?: boolean;
        signed_at?: string;
        completed_at?: string;
        signed_pdf_sha256?: string;
        filename?: string;
        pdf_base64?: string;
        verification_record?: DemoVerificationRecord;
      };
      if (!res.ok) {
        setSubmitError(data.error || "Could not complete signature.");
        setSubmitting(false);
        return;
      }

      if (data.sandbox && data.document_completed && data.pdf_base64) {
        if (data.verification_record) {
          saveLocalDemoReceipt(data.verification_record);
        }
        const binary = atob(data.pdf_base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        setSandboxCompletedPdf({
          blobUrl,
          filename: data.filename || "firma-sandbox-signed.pdf",
        });
        setSession((prev) =>
          prev
            ? {
                ...prev,
                document: {
                  ...prev.document,
                  status: "completed",
                  signed_pdf_sha256: data.signed_pdf_sha256 || prev.document.signed_pdf_sha256,
                  completed_at: data.completed_at || new Date().toISOString(),
                },
                signer: {
                  ...prev.signer,
                  status: "signed",
                  signed_at: data.signed_at || new Date().toISOString(),
                  signed_name: signedName.trim(),
                  signed_title: signedTitle.trim() || null,
                },
              }
            : prev
        );
      } else {
        await loadSession(true);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setSubmitError("Network error while submitting signature. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecline = async () => {
    setDeclining(true);
    try {
      const res = await fetch(`/api/sign/${encodeURIComponent(token)}/decline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: declineReason.trim() || "Declined by signer" }),
      });
      if (res.ok) {
        setShowDeclineModal(false);
        await loadSession(true);
      }
    } finally {
      setDeclining(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6">
        <Loader2 className="h-7 w-7 animate-spin text-slate-800" />
        <p className="text-sm font-medium text-slate-600">Loading secure document...</p>
      </div>
    );
  }

  if (notFoundError || !session) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-semibold text-slate-900">Document Unavailable</h1>
          <p className="mt-2 text-sm text-slate-600">
            {notFoundError || "This signing link could not be found."}
          </p>
          <Link
            href="/"
            className="mt-6 inline-flex items-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Return to Firma
          </Link>
        </div>
      </div>
    );
  }

  const { document: doc, signer, other_signers } = session;
  const pdfStreamUrl =
    sandboxCompletedPdf?.blobUrl ||
    `/api/sign/${encodeURIComponent(token)}/pdf${
      doc.status === "completed" ? `?v=${encodeURIComponent(doc.signed_pdf_sha256 || "done")}` : ""
    }`;
  const pdfDownloadUrl =
    sandboxCompletedPdf?.blobUrl || `/api/sign/${encodeURIComponent(token)}/pdf?download=1`;
  const pdfDownloadName = sandboxCompletedPdf?.filename;

  return (
    <div className="min-h-screen bg-[#f5f5f3]">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold tracking-tight text-white"
            >
              F
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-semibold text-slate-900 sm:text-base">
                  {doc.title}
                </h1>
                {session.sandbox && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200">
                    <Sparkles className="h-2.5 w-2.5" />
                    MCP Sandbox · 1h TTL
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-slate-500">
                From <span className="font-medium text-slate-700">{doc.sender_name}</span> ·{" "}
                {renderedPages} {renderedPages === 1 ? "page" : "pages"} ·{" "}
                <span className="font-mono text-[11px]">{doc.id}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Zoom Controls */}
            <div className="hidden items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 sm:inline-flex">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.15).toFixed(2)))}
                className="rounded-md p-1.5 text-slate-600 hover:bg-white hover:text-slate-900"
                title="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="w-11 text-center text-xs font-medium text-slate-600">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.6, +(z + 0.15).toFixed(2)))}
                className="rounded-md p-1.5 text-slate-600 hover:bg-white hover:text-slate-900"
                title="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            <a
              href={pdfDownloadUrl}
              download={pdfDownloadName}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {doc.status === "completed" ? "Signed PDF" : "Download PDF"}
              </span>
            </a>

            {canSign && (
              <>
                <button
                  type="button"
                  onClick={() => setShowDeclineModal(true)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                >
                  Decline
                </button>
                <button
                  type="button"
                  onClick={jumpToNextField}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 lg:hidden"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  Sign Now
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
        {/* Status Banners */}
        {doc.status === "completed" && (
          <div className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50/90 p-5 sm:p-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
                  <FileCheck2 className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-emerald-950">
                    Document Fully Executed &amp; Sealed
                  </h2>
                  <p className="mt-0.5 text-sm text-emerald-900/80">
                    All parties have signed. Your executed PDF below includes all flattened
                    signatures and the appended Certificate of Completion.
                  </p>
                  {doc.signed_pdf_sha256 && (
                    <p className="mt-2 font-mono text-[11px] break-all text-emerald-900/75">
                      SHA-256: {doc.signed_pdf_sha256}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <a
                  href={pdfDownloadUrl}
                  download={pdfDownloadName}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-800"
                >
                  <Download className="h-4 w-4" />
                  Download Signed PDF
                </a>
                <Link
                  href={`/verify?id=${encodeURIComponent(doc.id)}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-2.5 text-sm font-medium text-emerald-900 transition hover:bg-emerald-50"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Verify Record
                </Link>
              </div>
            </div>
          </div>
        )}

        {doc.status !== "completed" && signer.status === "signed" && (
          <div className="mb-6 rounded-2xl border border-blue-200 bg-blue-50 p-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
              <div>
                <h2 className="text-sm font-semibold text-blue-950">
                  Your signature has been recorded
                </h2>
                <p className="mt-1 text-sm text-blue-900/80">
                  Thank you, {signer.signed_name || signer.name}. Waiting for the remaining party
                  (or parties) to sign. Once everyone signs, this page will update with the
                  finalized PDF and Certificate of Completion.
                </p>
              </div>
            </div>
          </div>
        )}

        {signer.status === "waiting" &&
          (doc.status === "pending" || doc.status === "in_progress") && (
            <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-5">
              <div className="flex items-start gap-3">
                <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                <div>
                  <h2 className="text-sm font-semibold text-amber-950">
                    Waiting on an earlier signer
                  </h2>
                  <p className="mt-1 text-sm text-amber-900/80">
                    This document uses sequential signing. You can review the document below now,
                    and signing will unlock automatically as soon as earlier party(ies) finish.
                  </p>
                </div>
              </div>
            </div>
          )}

        {(doc.status === "declined" || doc.status === "voided" || doc.status === "expired") && (
          <div className="mb-6 rounded-2xl border border-red-200 bg-red-50 p-5">
            <div className="flex items-start gap-3">
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
              <div>
                <h2 className="text-sm font-semibold text-red-950 capitalize">
                  Document {doc.status}
                </h2>
                <p className="mt-1 text-sm text-red-900/80">
                  {doc.status === "voided"
                    ? doc.void_reason || "The sender voided this document."
                    : doc.status === "declined"
                      ? signer.decline_reason || "A party declined to sign this document."
                      : "This signing link has expired."}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Main Split Layout */}
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Document Viewer Column */}
          <div className={canSign ? "lg:col-span-7 xl:col-span-8" : "lg:col-span-8 xl:col-span-8"}>
            {doc.description && (
              <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
                <span className="font-semibold text-slate-900">Note from {doc.sender_name}: </span>
                {doc.description}
              </div>
            )}

            {canSign &&
              doc.signing_mode === "placed_fields" &&
              missingRequiredFields.length > 0 && (
                <div className="mb-4 flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
                  <span>
                    <strong>{missingRequiredFields.length}</strong> required field
                    {missingRequiredFields.length === 1 ? "" : "s"} remaining on the document
                  </span>
                  <button
                    type="button"
                    onClick={jumpToNextField}
                    className="rounded-lg bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700"
                  >
                    Next Field
                  </button>
                </div>
              )}

            <PdfViewer
              pdfUrl={pdfStreamUrl}
              zoom={zoom}
              fields={session.fields}
              fieldValues={fieldValues}
              signaturePreviewUrl={signature?.signature_png_base64 ?? null}
              interactive={canSign && doc.signing_mode === "placed_fields"}
              activeFieldId={activeFieldId}
              onFieldChange={handleFieldChange}
              onSelectSignatureField={() => {
                signPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              onPagesLoaded={setRenderedPages}
            />
          </div>

          {/* Right Sidebar: Signing Card or Execution Details */}
          <div
            ref={signPanelRef}
            className="space-y-4 lg:sticky lg:top-20 lg:col-span-5 xl:col-span-4"
          >
            {canSign ? (
              <form
                onSubmit={handleSignSubmit}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">Sign Document</h2>
                    <p className="text-xs text-slate-500">
                      Signing as <span className="font-medium text-slate-700">{signer.email}</span>
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700">
                    <Lock className="h-3 w-3" />
                    ESIGN
                  </span>
                </div>

                <div className="mt-4 space-y-4">
                  {/* Legal Name & Optional Title */}
                  <div className="grid grid-cols-1 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Full Legal Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={signedName}
                        onChange={(e) => setSignedName(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                        placeholder="Jane Doe"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Title / Company <span className="text-slate-400">(optional)</span>
                      </label>
                      <input
                        type="text"
                        value={signedTitle}
                        onChange={(e) => setSignedTitle(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                        placeholder="Founder, Acme LLC"
                      />
                    </div>
                  </div>

                  {/* Signature Pad */}
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">
                      Your Signature <span className="text-red-500">*</span>
                    </label>
                    <SignaturePad defaultName={signedName} onChange={handleSignatureChange} />
                  </div>

                  {/* ESIGN Act Disclosure */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={esignConsent}
                        onChange={(e) => setEsignConsent(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded-sm border-slate-300 accent-slate-900"
                      />
                      <span className="text-xs leading-relaxed text-slate-700">
                        <strong className="font-semibold text-slate-900">
                          I agree to sign electronically.
                        </strong>{" "}
                        {session.esign_disclosure.text}
                      </span>
                    </label>
                  </div>

                  {submitError && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                      {submitError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Sealing &amp; Generating Certificate...
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4" />
                        Adopt Signature &amp; Sign Document
                      </>
                    )}
                  </button>

                  <p className="text-center text-[11px] text-slate-400">
                    Your IP address, UTC timestamp, and SHA-256 document hash are sealed into the
                    audit certificate.
                  </p>
                </div>
              </form>
            ) : null}

            {/* Parties & Cryptographic Integrity Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Signing Parties
              </h3>
              <ul className="mt-3 divide-y divide-slate-100">
                {other_signers.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {p.name}{" "}
                        {p.is_current && (
                          <span className="text-xs font-normal text-slate-400">(you)</span>
                        )}
                      </p>
                      {p.role && <p className="truncate text-xs text-slate-500">{p.role}</p>}
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                        p.status === "signed"
                          ? "bg-emerald-50 text-emerald-700"
                          : p.status === "declined"
                            ? "bg-red-50 text-red-700"
                            : p.status === "waiting"
                              ? "bg-slate-100 text-slate-500"
                              : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {p.status}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="mt-4 border-t border-slate-100 pt-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <FileText className="h-3.5 w-3.5 text-slate-400" />
                  Document Integrity Fingerprint
                </div>
                <p className="mt-1 font-mono text-[10px] break-all text-slate-500">
                  Original SHA-256: {doc.original_pdf_sha256}
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Decline Modal */}
      {showDeclineModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Decline to Sign</h3>
            <p className="mt-1.5 text-sm text-slate-600">
              You have the right to decline electronic signing and request a paper copy from{" "}
              <strong>{doc.sender_name}</strong>. Please share an optional reason:
            </p>
            <textarea
              rows={3}
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
              placeholder="e.g., Need edits to section 3, or prefer paper copy..."
              className="mt-3 w-full rounded-xl border border-slate-200 p-3 text-sm text-slate-900 outline-none focus:border-slate-900"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeclineModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={declining}
                onClick={handleDecline}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {declining && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Decline
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
