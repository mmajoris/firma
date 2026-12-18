"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileCheck2,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { DEMO_RECEIPT_STORAGE_KEY } from "@/lib/types";
import { PdfViewer } from "./PdfViewer";
import { SignaturePad, type SignatureOutput } from "./SignaturePad";

interface DemoVerificationRecord {
  verified: boolean;
  matched_by: "signed_pdf_sha256";
  hash_matches_signed_pdf: boolean;
  demo: true;
  audit_chain: {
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
    signed_pdf_sha256: string;
    created_at: string;
    completed_at: string;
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
  };
}

interface CompletedDemoState {
  filename: string;
  blobUrl: string;
  record: DemoVerificationRecord;
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function saveDemoReceipt(record: DemoVerificationRecord) {
  try {
    const raw = window.sessionStorage.getItem(DEMO_RECEIPT_STORAGE_KEY);
    const existing = raw ? (JSON.parse(raw) as DemoVerificationRecord[]) : [];
    const next = [record, ...existing.filter((r) => r.document.id !== record.document.id)].slice(
      0,
      10
    );
    window.sessionStorage.setItem(DEMO_RECEIPT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function DemoSigningExperience({
  documentTitle,
  senderName,
  esignVersion,
  esignDisclosureText,
}: {
  documentTitle: string;
  senderName: string;
  esignVersion: string;
  esignDisclosureText: string;
}) {
  const [zoom, setZoom] = useState(1.05);
  const [renderedPages, setRenderedPages] = useState(1);

  const [signedName, setSignedName] = useState("Jane Doe");
  const [signedTitle, setSignedTitle] = useState("VP of Engineering, Example Corp");
  const [signature, setSignature] = useState<SignatureOutput | null>(null);
  const [esignConsent, setEsignConsent] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<CompletedDemoState | null>(null);

  useEffect(() => {
    return () => {
      if (completed?.blobUrl) {
        URL.revokeObjectURL(completed.blobUrl);
      }
    };
  }, [completed]);

  const handleSignatureChange = useCallback((sig: SignatureOutput | null) => {
    setSignature(sig);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!esignConsent) {
      setSubmitError("Please check the ESIGN electronic signature consent box before signing.");
      return;
    }
    if (!signedName.trim()) {
      setSubmitError("Please enter your full name.");
      return;
    }
    if (!signature) {
      setSubmitError("Please draw or type your signature above.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/demo/sign", {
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
        }),
      });

      const data = (await res.json()) as {
        error?: string;
        filename?: string;
        pdf_base64?: string;
        verification_record?: DemoVerificationRecord;
      };

      if (!res.ok || !data.pdf_base64 || !data.verification_record) {
        setSubmitError(data.error || "Could not finalize the demo PDF. Please try again.");
        setSubmitting(false);
        return;
      }

      const blob = base64ToBlob(data.pdf_base64, "application/pdf");
      const blobUrl = URL.createObjectURL(blob);
      saveDemoReceipt(data.verification_record);

      setCompleted({
        filename: data.filename || "firma-demo-mutual-nda-signed.pdf",
        blobUrl,
        record: data.verification_record,
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setSubmitError("Network error while sealing the demo PDF.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    if (completed?.blobUrl) {
      URL.revokeObjectURL(completed.blobUrl);
    }
    setCompleted(null);
    setEsignConsent(false);
    setSubmitError(null);
  };

  const activePdfUrl = completed ? completed.blobUrl : "/api/demo/pdf";

  return (
    <div className="flex min-h-screen flex-col bg-[#f5f5f3]">
      {/* Sticky Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </Link>
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
                F
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">{documentTitle}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200">
                    <Sparkles className="h-2.5 w-2.5" />
                    Interactive Sandbox
                  </span>
                </div>
                <div className="text-[11px] text-slate-500">
                  From {senderName} · {renderedPages} {renderedPages === 1 ? "page" : "pages"} ·
                  Stateless (nothing saved on server)
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                title="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[46px] text-center font-mono text-[11px] text-slate-600">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                title="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            {completed && (
              <a
                href={completed.blobUrl}
                download={completed.filename}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                Download Sealed PDF
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        {/* Completion Banner */}
        {completed && (
          <div className="mb-6 overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-emerald-600 px-6 py-4 text-white">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-6 w-6 shrink-0" />
                <div>
                  <h1 className="text-base font-semibold">
                    Document Signed &amp; Cryptographically Sealed
                  </h1>
                  <p className="text-xs opacity-90">
                    Your signature is permanently flattened on Page 2, with a hash-chained
                    Certificate of Completion appended on Page 3. Scroll below to inspect it.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/25"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Sign Again
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-xs font-medium text-slate-500">
                  Sealed PDF SHA-256 Fingerprint ({completed.record.document.id})
                </div>
                <div className="truncate font-mono text-xs text-slate-800">
                  {completed.record.document.signed_pdf_sha256}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  href={completed.blobUrl}
                  download={completed.filename}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Signed PDF
                </a>
                <Link
                  href={`/verify?id=${encodeURIComponent(completed.record.document.id)}`}
                  className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Verify SHA-256 on /verify
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </div>
        )}

        {/* Two-column layout: PDF Viewer on left, Signing Panel on right */}
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Document Preview */}
          <div className={completed ? "lg:col-span-12" : "lg:col-span-7"}>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                {completed
                  ? "Sealed PDF Preview (Original + Execution Page + Audit Certificate)"
                  : "Auto-Typeset PDF Preview (from Markdown)"}
              </span>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                <Lock className="h-3 w-3" />
                Zero server storage
              </span>
            </div>
            <PdfViewer
              pdfUrl={activePdfUrl}
              zoom={zoom}
              onPagesLoaded={(count) => setRenderedPages(count)}
            />
          </div>

          {/* Signing Panel */}
          {!completed && (
            <form
              onSubmit={handleSubmit}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:sticky lg:top-20 lg:col-span-5"
            >
              <div className="flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 text-slate-900" />
                <h2 className="text-base font-semibold text-slate-900">Sign Demo Agreement</h2>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Test the real Firma signing &amp; PDF-flattening pipeline. Your signature is burned
                into a downloadable PDF in memory and immediately discarded.
              </p>

              <div className="mt-4 space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Full Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={signedName}
                    onChange={(e) => setSignedName(e.target.value)}
                    placeholder="Jane Doe"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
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
                    placeholder="VP of Engineering, Example Corp"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    Your Signature <span className="text-rose-500">*</span>
                  </label>
                  <SignaturePad defaultName={signedName} onChange={handleSignatureChange} />
                </div>

                {/* ESIGN Consent Box */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={esignConsent}
                      onChange={(e) => setEsignConsent(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                    />
                    <span className="text-[11px] leading-relaxed text-slate-600">
                      <strong className="font-semibold text-slate-800">
                        ESIGN &amp; UETA Consent ({esignVersion}):
                      </strong>{" "}
                      {esignDisclosureText}
                    </span>
                  </label>
                </div>

                {submitError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                    {submitError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-60"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Flattening &amp; Sealing PDF...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" />
                      Adopt &amp; Sign Demo PDF
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
