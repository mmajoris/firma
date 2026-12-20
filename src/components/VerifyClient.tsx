"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  FileSearch,
  Info,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  isDemoDocumentId,
  isSandboxDocumentId,
  lookupLocalDemoReceipt,
  type DemoVerificationRecord,
} from "@/lib/demo-receipts";

interface VerificationResult extends DemoVerificationRecord {
  demo_ephemeral?: boolean;
  sandbox_ephemeral?: boolean;
  demo_stateless?: boolean;
  message?: string;
}

async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function VerifyClient({
  initialId,
  demoMode = false,
}: {
  initialId?: string;
  demoMode?: boolean;
}) {
  const [query, setQuery] = useState(initialId || "");
  const [loading, setLoading] = useState(false);
  const [computedHash, setComputedHash] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [lastQuery, setLastQuery] = useState<{ id?: string; sha256?: string } | null>(null);
  const [searched, setSearched] = useState(false);

  const runVerify = useCallback(
    async (params: { id?: string; sha256?: string }) => {
      setLoading(true);
      setSearched(true);
      setLastQuery(params);
      const canUseLocalReceipt =
        demoMode || isDemoDocumentId(params.id) || isSandboxDocumentId(params.id);
      try {
        const qs = params.sha256
          ? `sha256=${encodeURIComponent(params.sha256)}`
          : `id=${encodeURIComponent(params.id || "")}`;
        const res = await fetch(`/api/verify?${qs}`, { cache: "no-store" });
        const data = (await res.json()) as VerificationResult;
        if (!data.document && canUseLocalReceipt) {
          const demoMatch = lookupLocalDemoReceipt(params);
          if (demoMatch) {
            setResult(demoMatch);
            return;
          }
        }
        setResult(data);
      } catch {
        if (canUseLocalReceipt) {
          const demoMatch = lookupLocalDemoReceipt(params);
          if (demoMatch) {
            setResult(demoMatch);
            return;
          }
        }
        setResult({
          verified: false,
          matched_by: null,
          hash_matches_signed_pdf: null,
          document: null,
          demo_ephemeral: isDemoDocumentId(params.id),
          sandbox_ephemeral: isSandboxDocumentId(params.id),
        });
      } finally {
        setLoading(false);
      }
    },
    [demoMode]
  );

  useEffect(() => {
    if (initialId) {
      runVerify({ id: initialId });
    }
  }, [initialId, runVerify]);

  const handleFile = async (file: File) => {
    setFileName(file.name);
    setLoading(true);
    const hash = await computeFileSha256(file);
    setComputedHash(hash);
    setQuery(hash);
    await runVerify({ sha256: hash });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setFileName(null);
    setComputedHash(null);
    if (/^[a-f0-9]{64}$/i.test(trimmed)) {
      await runVerify({ sha256: trimmed });
    } else {
      await runVerify({ id: trimmed });
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f5f3]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
              F
            </span>
            <span className="text-base font-semibold tracking-tight text-slate-900">Firma</span>
          </Link>
          <span className="text-xs font-medium text-slate-500">Tamper-Evidence Verification</span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <div className="text-center">
          <div className="mx-auto inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            Zero-Upload Local SHA-256 Hashing
          </div>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Verify a Signed Document
          </h1>
          <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600">
            Drop a signed PDF below to compute its SHA-256 fingerprint locally in your browser (your
            file is never uploaded), or look up a Document ID.
          </p>
        </div>

        {/* File Dropzone */}
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) handleFile(f);
          }}
          className="mt-8 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-white px-6 py-10 text-center transition hover:border-slate-900 hover:bg-slate-50/50"
        >
          <input
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
            }}
          />
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <Upload className="h-5 w-5" />
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Drop a signed PDF here or click to select
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Computed locally via Web Crypto API — document contents never leave your device
          </p>
          {fileName && computedHash && (
            <div className="mt-4 rounded-lg bg-slate-100 px-3 py-2 text-left font-mono text-[11px] text-slate-700">
              <div className="font-sans text-xs font-medium text-slate-900">{fileName}</div>
              <div className="mt-0.5 break-all">SHA-256: {computedHash}</div>
            </div>
          )}
        </label>

        {/* Manual Lookup */}
        <form onSubmit={handleSubmit} className="mt-4 flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Or enter a Document ID (doc_...) or 64-char SHA-256 hash"
              className="w-full rounded-xl border border-slate-200 bg-white py-3 pr-4 pl-10 font-mono text-xs text-slate-900 outline-none focus:border-slate-900 sm:text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSearch className="h-4 w-4" />}
            Verify
          </button>
        </form>

        {demoMode && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              Want a sealed PDF to test? Sign one in 10 seconds in the interactive sandbox, then
              drop the downloaded file here.
            </span>
            <Link
              href="/demo"
              className="font-semibold text-slate-900 underline underline-offset-2 hover:text-slate-700"
            >
              Open Live Signing Demo →
            </Link>
          </div>
        )}

        {/* Verification Output */}
        {searched && !loading && result && (
          <div className="mt-8">
            {result.document ? (
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
                <div
                  className={`flex items-center gap-3 px-6 py-4 ${
                    result.verified && result.document.status === "completed"
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-900 text-white"
                  }`}
                >
                  <CheckCircle2 className="h-6 w-6 shrink-0" />
                  <div>
                    <h2 className="text-base font-semibold">
                      {result.matched_by === "signed_pdf_sha256"
                        ? "Authentic Executed PDF — Exact SHA-256 Match"
                        : result.matched_by === "original_pdf_sha256"
                          ? "Matches Original Unsigned PDF Fingerprint"
                          : `Verified Firma Record (${result.document.status.toUpperCase()})`}
                    </h2>
                    <p className="text-xs opacity-85">
                      Audit chain integrity:{" "}
                      {result.audit_chain?.valid
                        ? `VERIFIED (${result.audit_chain.count} cryptographically chained events)`
                        : "FAILED"}
                      {result.sandbox
                        ? " · Public MCP Sandbox (1h TTL)"
                        : result.demo
                          ? " · Interactive Demo Session"
                          : ""}
                    </p>
                  </div>
                </div>

                <div className="space-y-6 p-6">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <div className="text-xs font-medium text-slate-500">Document Title</div>
                      <div className="mt-0.5 text-sm font-semibold text-slate-900">
                        {result.document.title}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-slate-500">Document ID</div>
                      <div className="mt-0.5 font-mono text-sm text-slate-900">
                        {result.document.id}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-slate-500">Sender</div>
                      <div className="mt-0.5 text-sm text-slate-900">
                        {result.document.sender_name}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-slate-500">Completed At (UTC)</div>
                      <div className="mt-0.5 text-sm text-slate-900">
                        {result.document.completed_at
                          ? new Date(result.document.completed_at).toUTCString()
                          : "In Progress"}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-xl bg-slate-50 p-4 font-mono text-[11px] text-slate-700">
                    <div className="break-all">
                      <span className="font-sans font-semibold text-slate-500">
                        Original SHA-256:{" "}
                      </span>
                      {result.document.original_pdf_sha256}
                    </div>
                    {result.document.signed_pdf_sha256 && (
                      <div className="break-all">
                        <span className="font-sans font-semibold text-slate-500">
                          Signed SHA-256:{" "}
                        </span>
                        {result.document.signed_pdf_sha256}
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                      Signers
                    </h3>
                    <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                      {result.document.signers.map((s, i) => (
                        <div
                          key={i}
                          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                        >
                          <div>
                            <span className="font-medium text-slate-900">{s.name}</span>
                            {s.role && (
                              <span className="ml-2 text-xs text-slate-500">({s.role})</span>
                            )}
                            {s.esign_consent_version && (
                              <div className="text-xs text-slate-500">
                                ESIGN Consent {s.esign_consent_version}
                              </div>
                            )}
                          </div>
                          <div className="text-right">
                            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 capitalize">
                              {s.status}
                            </span>
                            {s.signed_at && (
                              <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                                {new Date(s.signed_at).toISOString()}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                      Hash-Chained Audit Events ({result.document.audit_events.length})
                    </h3>
                    <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500">
                          <tr>
                            <th className="px-3 py-2 font-medium">Timestamp (UTC)</th>
                            <th className="px-3 py-2 font-medium">Event</th>
                            <th className="px-3 py-2 font-medium">Actor</th>
                            <th className="px-3 py-2 font-medium">Chain Hash</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {result.document.audit_events.map((evt) => (
                            <tr key={evt.id}>
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                                {evt.created_at}
                              </td>
                              <td className="px-3 py-2 font-medium text-slate-900">
                                {evt.event_type}
                              </td>
                              <td className="px-3 py-2 text-slate-600">
                                {evt.actor_name || "System"}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                                {evt.event_hash.slice(0, 16)}...
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            ) : result.demo_ephemeral ||
              result.sandbox_ephemeral ||
              isDemoDocumentId(lastQuery?.id) ||
              isSandboxDocumentId(lastQuery?.id) ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-6 text-center">
                <Info className="mx-auto h-8 w-8 text-amber-600" />
                <h2 className="mt-2 text-base font-semibold text-amber-950">
                  {result.sandbox_ephemeral || isSandboxDocumentId(lastQuery?.id)
                    ? "Ephemeral Sandbox Document Not Stored Permanently"
                    : "Stateless Demo Record Lives Only in Your Signing Browser"}
                </h2>
                <p className="mx-auto mt-1.5 max-w-xl text-sm leading-relaxed text-amber-900">
                  {result.sandbox_ephemeral || isSandboxDocumentId(lastQuery?.id)
                    ? "Public MCP sandbox documents expire automatically after 1 hour and are not saved to a permanent database. This is not a tamper error — drop your downloaded PDF above to compute its local SHA-256 fingerprint and compare it against the Certificate of Completion."
                    : "The interactive /demo runs completely statelessly with zero server storage, so demo receipts only live in the browser where you signed (opening in another browser or private window won't see it). Drop your downloaded PDF above to compute its local SHA-256 fingerprint and compare it against Page 3."}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <Link
                    href="/demo"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    Open Live Signing Demo
                  </Link>
                  <Link
                    href="/#mcp"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-semibold text-amber-950 transition hover:bg-amber-100/60"
                  >
                    Try Public MCP Sandbox
                  </Link>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
                <ShieldAlert className="mx-auto h-8 w-8 text-red-600" />
                <h2 className="mt-2 text-base font-semibold text-red-950">No Matching Record</h2>
                <p className="mx-auto mt-1 max-w-xl text-sm text-red-800">
                  {result.demo_stateless
                    ? "No local demo receipt or active 1-hour sandbox record matched this lookup. This public demo runs without a server database; drop a PDF you signed in this browser or deploy self-hosted Firma for permanent record verification."
                    : "No document matched that Document ID or SHA-256 fingerprint. If a PDF was modified after signing, its SHA-256 hash will no longer match the sealed record."}
                </p>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
