"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Ban,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  ShieldAlert,
} from "lucide-react";

interface AdminSigner {
  id: string;
  name: string;
  email: string;
  role: string | null;
  signing_order: number;
  status: string;
  signing_url: string;
  viewed_at: string | null;
  signed_at: string | null;
  signed_name: string | null;
  signed_title: string | null;
  signed_ip: string | null;
  declined_at: string | null;
  decline_reason: string | null;
}

interface AdminAuditEvent {
  id: string;
  event_type: string;
  actor_name: string | null;
  actor_email: string | null;
  ip_address: string | null;
  created_at: string;
  event_hash: string;
}

interface AdminDocument {
  id: string;
  title: string;
  description: string | null;
  status: string;
  source_type: string;
  signing_mode: string;
  page_count: number;
  sender_name: string;
  sender_email: string | null;
  original_pdf_sha256: string;
  signed_pdf_sha256: string | null;
  verify_url: string;
  download_original_url: string;
  download_signed_url: string | null;
  created_at: string;
  completed_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
  audit_chain: { valid: boolean; count: number };
  signers: AdminSigner[];
  audit_events: AdminAuditEvent[];
}

interface SettingsPayload {
  org_name: string;
  owner_email: string | null;
  webhook_url: string | null;
  updated_at: string | null;
  saved_overrides: {
    org_name: string | null;
    owner_email: string | null;
    webhook_url: string | null;
    updated_at: string | null;
  };
  env_defaults: {
    org_name: string;
    owner_email: string | null;
    webhook_url: string | null;
    from_email: string;
    email_configured: boolean;
    database: string;
    storage: string;
    ephemeral_storage_warning?: boolean;
    base_url: string;
  };
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function statusPillClass(status: string): string {
  switch (status) {
    case "completed":
    case "signed":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "in_progress":
    case "viewed":
      return "bg-blue-50 text-blue-700 border-blue-200";
    case "pending":
      return "bg-amber-50 text-amber-700 border-amber-200";
    case "declined":
      return "bg-red-50 text-red-700 border-red-200";
    case "voided":
    case "expired":
      return "bg-slate-100 text-slate-600 border-slate-200";
    default:
      return "bg-slate-100 text-slate-600 border-slate-200";
  }
}

export function AdminConsole() {
  const [checkingSession, setCheckingSession] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);

  // Login state
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  // Main UI state
  const [tab, setTab] = useState<"documents" | "settings">("documents");
  const [documents, setDocuments] = useState<AdminDocument[]>([]);
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Document filters & expansion
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Void modal
  const [voidTarget, setVoidTarget] = useState<AdminDocument | null>(null);
  const [voidReason, setVoidReason] = useState("");

  // Settings form
  const [orgNameInput, setOrgNameInput] = useState("");
  const [ownerEmailInput, setOwnerEmailInput] = useState("");
  const [webhookUrlInput, setWebhookUrlInput] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  const showToast = useCallback((kind: "ok" | "err", text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 4500);
  }, []);

  const loadAll = useCallback(async () => {
    setLoadingData(true);
    try {
      const [docsRes, settingsRes] = await Promise.all([
        fetch("/api/v1/documents?limit=100", { cache: "no-store" }),
        fetch("/api/v1/settings", { cache: "no-store" }),
      ]);
      if (docsRes.status === 401 || settingsRes.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (docsRes.ok) {
        const d = (await docsRes.json()) as { documents: AdminDocument[] };
        setDocuments(d.documents || []);
      }
      if (settingsRes.ok) {
        const s = (await settingsRes.json()) as SettingsPayload;
        setSettings(s);
        setOrgNameInput(s.saved_overrides.org_name ?? s.org_name ?? "");
        setOwnerEmailInput(s.saved_overrides.owner_email ?? s.owner_email ?? "");
        setWebhookUrlInput(s.saved_overrides.webhook_url ?? s.webhook_url ?? "");
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/admin/session", { cache: "no-store" });
        const data = (await res.json()) as { authenticated: boolean };
        setAuthenticated(Boolean(data.authenticated));
        if (data.authenticated) {
          await loadAll();
        }
      } finally {
        setCheckingSession(false);
      }
    })();
  }, [loadAll]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoggingIn(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: apiKeyInput }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setLoginError(data.error || "Invalid API key.");
        return;
      }
      setApiKeyInput("");
      setAuthenticated(true);
      await loadAll();
    } catch {
      setLoginError("Network error while signing in.");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    setAuthenticated(false);
    setDocuments([]);
    setSettings(null);
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1800);
    } catch {
      showToast("err", "Could not copy to clipboard");
    }
  };

  const handleRemind = async (docId: string, signerEmail: string) => {
    const key = `remind:${docId}:${signerEmail}`;
    setBusyAction(key);
    try {
      const res = await fetch(`/api/v1/documents/${encodeURIComponent(docId)}/remind`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signer: signerEmail }),
      });
      const data = (await res.json()) as {
        email_sent?: boolean;
        email_error?: string;
        error?: string;
      };
      if (!res.ok) {
        showToast("err", data.error || "Failed to send reminder");
      } else if (data.email_sent) {
        showToast("ok", `Reminder email sent to ${signerEmail}`);
        await loadAll();
      } else {
        showToast("err", data.email_error || "Email not sent");
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleVoid = async () => {
    if (!voidTarget) return;
    setBusyAction(`void:${voidTarget.id}`);
    try {
      const res = await fetch(`/api/v1/documents/${encodeURIComponent(voidTarget.id)}/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: voidReason.trim() || "Voided by admin" }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        showToast("err", data.error || "Failed to void document");
      } else {
        showToast("ok", `Voided "${voidTarget.title}"`);
        setVoidTarget(null);
        setVoidReason("");
        await loadAll();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await fetch("/api/v1/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          org_name: orgNameInput.trim() || null,
          owner_email: ownerEmailInput.trim() || null,
          webhook_url: webhookUrlInput.trim() || null,
        }),
      });
      const data = (await res.json()) as SettingsPayload & { error?: string };
      if (!res.ok) {
        showToast("err", data.error || "Failed to save settings");
      } else {
        setSettings(data);
        showToast("ok", "Settings saved — active immediately for all agents.");
      }
    } catch {
      showToast("err", "Network error while saving settings");
    } finally {
      setSavingSettings(false);
    }
  };

  const stats = useMemo(() => {
    const total = documents.length;
    const awaiting = documents.filter(
      (d) => d.status === "pending" || d.status === "in_progress"
    ).length;
    const completed = documents.filter((d) => d.status === "completed").length;
    const closed = documents.filter(
      (d) => d.status === "voided" || d.status === "declined" || d.status === "expired"
    ).length;
    return { total, awaiting, completed, closed };
  }, [documents]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((doc) => {
      if (statusFilter !== "all" && doc.status !== statusFilter) return false;
      if (!q) return true;
      if (doc.title.toLowerCase().includes(q) || doc.id.toLowerCase().includes(q)) return true;
      return doc.signers.some(
        (s) => s.name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q)
      );
    });
  }, [documents, statusFilter, search]);

  if (checkingSession) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f5f5f3]">
        <Loader2 className="h-6 w-6 animate-spin text-slate-700" />
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#f5f5f3] px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-xs">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-sm font-bold text-white">
              F
            </span>
            <div>
              <h1 className="text-base font-semibold text-slate-900">Firma Admin</h1>
              <p className="text-xs text-slate-500">Sign in with your Firma API key</p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">
                FIRMA_API_KEY
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type={showKey ? "text" : "password"}
                  required
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="Paste your API key"
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-10 pl-9 font-mono text-xs text-slate-900 outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700"
                  title={showKey ? "Hide key" : "Show key"}
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {loginError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={loggingIn}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
            >
              {loggingIn && <Loader2 className="h-4 w-4 animate-spin" />}
              Unlock Admin Console
            </button>
          </form>

          <div className="mt-5 text-center">
            <Link href="/" className="text-xs text-slate-500 hover:text-slate-900">
              ← Back to Firma
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f5f5f3]">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
                F
              </span>
              <span className="text-base font-semibold tracking-tight text-slate-900">Firma</span>
            </Link>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
              Admin
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5">
              <button
                type="button"
                onClick={() => setTab("documents")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  tab === "documents"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                Documents
              </button>
              <button
                type="button"
                onClick={() => setTab("settings")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  tab === "settings"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Settings className="h-3.5 w-3.5" />
                Settings
              </button>
            </div>

            <button
              type="button"
              onClick={loadAll}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              title="Refresh"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <Link
              href="/verify"
              className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:inline-flex"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Verify
            </Link>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
              title="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div className="fixed right-5 bottom-5 z-50">
          <div
            className={`rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg ${
              toast.kind === "ok"
                ? "border-emerald-200 bg-emerald-950 text-white"
                : "border-red-200 bg-red-600 text-white"
            }`}
          >
            {toast.text}
          </div>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
        {settings?.env_defaults.ephemeral_storage_warning && (
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3.5 text-xs text-amber-950">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <strong className="font-semibold">
                Warning: Local Disk Storage Active in Production
              </strong>
              <p className="mt-0.5 text-amber-900">
                <code>DATABASE_URL</code> is not set, so signed contracts and audit trails are being
                saved to local disk (<code>.firma-data/</code>). Attach PostgreSQL (or mount a
                persistent volume) so executed agreements are never lost on restart.
              </p>
            </div>
          </div>
        )}

        {tab === "documents" ? (
          <div className="space-y-6">
            {/* Summary KPIs */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-medium text-slate-500">Total Documents</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">{stats.total}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-medium text-slate-500">Awaiting Signature</div>
                <div className="mt-1 text-2xl font-bold text-amber-600">{stats.awaiting}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-medium text-slate-500">Completed</div>
                <div className="mt-1 text-2xl font-bold text-emerald-700">{stats.completed}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-medium text-slate-500">Voided / Declined</div>
                <div className="mt-1 text-2xl font-bold text-slate-500">{stats.closed}</div>
              </div>
            </div>

            {/* Filter & Search Bar */}
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div className="flex flex-wrap items-center gap-1.5">
                {["all", "pending", "in_progress", "completed", "declined", "voided", "expired"].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition ${
                      statusFilter === st
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {st.replace("_", " ")}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search title, signer, or doc_..."
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-8 text-xs text-slate-900 outline-none focus:border-slate-900"
                />
              </div>
            </div>

            {/* Documents List */}
            {filteredDocs.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
                <FileText className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-3 text-sm font-medium text-slate-900">No documents found</p>
                <p className="mt-1 text-xs text-slate-500">
                  Tell one of your agents to put a document on Firma via MCP to see it here.
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
                {filteredDocs.map((doc) => {
                  const isOpen = expandedId === doc.id;
                  const signedCount = doc.signers.filter((s) => s.status === "signed").length;
                  return (
                    <div key={doc.id}>
                      {/* Summary Row */}
                      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 hover:bg-slate-50/70 sm:px-5">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : doc.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                          ) : (
                            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-semibold text-slate-900">
                                {doc.title}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${statusPillClass(doc.status)}`}
                              >
                                {doc.status.replace("_", " ")}
                              </span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                              <span className="font-mono text-[11px]">{doc.id}</span>
                              <span>
                                {signedCount}/{doc.signers.length} signed
                              </span>
                              <span>From {doc.sender_name}</span>
                              <span>{fmtDate(doc.completed_at || doc.created_at)}</span>
                            </div>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {doc.download_signed_url ? (
                            <a
                              href={`/api/v1/documents/${encodeURIComponent(doc.id)}/pdf`}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                            >
                              <FileCheck2 className="h-3.5 w-3.5" />
                              Signed PDF
                            </a>
                          ) : (
                            <a
                              href={`/api/v1/documents/${encodeURIComponent(doc.id)}/pdf?type=original`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Download className="h-3.5 w-3.5" />
                              PDF
                            </a>
                          )}
                        </div>
                      </div>

                      {/* Expanded Details */}
                      {isOpen && (
                        <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-4 sm:px-11">
                          {/* Signers */}
                          <div className="space-y-2">
                            <div className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                              Signers
                            </div>
                            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                              {doc.signers.map((s) => {
                                const canRemind =
                                  (doc.status === "pending" || doc.status === "in_progress") &&
                                  (s.status === "pending" || s.status === "viewed");
                                const remindKey = `remind:${doc.id}:${s.email}`;
                                const copyId = `link:${s.id}`;
                                return (
                                  <div
                                    key={s.id}
                                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                                  >
                                    <div>
                                      <div className="flex items-center gap-2">
                                        <span className="font-semibold text-slate-900">
                                          {s.signed_name || s.name}
                                        </span>
                                        <span className="text-slate-500">&lt;{s.email}&gt;</span>
                                        {s.role && (
                                          <span className="rounded-sm bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                            {s.role}
                                          </span>
                                        )}
                                      </div>
                                      <div className="mt-0.5 text-[11px] text-slate-500">
                                        {s.signed_at
                                          ? `Signed ${fmtDate(s.signed_at)} · IP ${s.signed_ip || "N/A"}`
                                          : s.declined_at
                                            ? `Declined ${fmtDate(s.declined_at)}: ${s.decline_reason || ""}`
                                            : s.viewed_at
                                              ? `Viewed ${fmtDate(s.viewed_at)}`
                                              : "Not viewed yet"}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-1.5">
                                      <span
                                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${statusPillClass(s.status)}`}
                                      >
                                        {s.status}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => copyText(copyId, s.signing_url)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                      >
                                        {copiedKey === copyId ? (
                                          <>
                                            <Check className="h-3 w-3 text-emerald-600" />
                                            Copied
                                          </>
                                        ) : (
                                          <>
                                            <Copy className="h-3 w-3" />
                                            Copy Link
                                          </>
                                        )}
                                      </button>
                                      {canRemind && (
                                        <button
                                          type="button"
                                          disabled={busyAction === remindKey}
                                          onClick={() => handleRemind(doc.id, s.email)}
                                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                        >
                                          {busyAction === remindKey ? (
                                            <Loader2 className="h-3 w-3 animate-spin" />
                                          ) : (
                                            <Bell className="h-3 w-3" />
                                          )}
                                          Remind
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Integrity & Actions */}
                          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
                            <div className="space-y-1 text-[11px] text-slate-600">
                              <div className="flex items-center gap-1.5 font-medium">
                                {doc.audit_chain.valid ? (
                                  <>
                                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                                    <span className="text-emerald-700">
                                      Audit Chain Verified ({doc.audit_chain.count} events)
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                                    <span className="text-amber-700">
                                      Legacy Pre-Canonical Chain ({doc.audit_chain.count} events)
                                    </span>
                                  </>
                                )}
                              </div>
                              <div className="font-mono text-[10px] break-all text-slate-500">
                                Original SHA-256: {doc.original_pdf_sha256}
                              </div>
                              {doc.signed_pdf_sha256 && (
                                <div className="font-mono text-[10px] break-all text-slate-500">
                                  Signed SHA-256: {doc.signed_pdf_sha256}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/verify?id=${encodeURIComponent(doc.id)}`}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Verify Page
                              </Link>
                              <a
                                href={`/api/v1/documents/${encodeURIComponent(doc.id)}/pdf?type=original`}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Original PDF
                              </a>
                              {doc.status !== "completed" && doc.status !== "voided" && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVoidTarget(doc);
                                    setVoidReason("");
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                  Void
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Settings Tab */
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleSaveSettings}
              className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-7"
            >
              <div className="border-b border-slate-100 pb-4">
                <h2 className="text-base font-semibold text-slate-900">Default Settings</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Saved in PostgreSQL and applied immediately across all MCP &amp; REST requests (no
                  redeploy needed). Agents can still override these per document.
                </p>
              </div>

              <div className="mt-5 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    Default Organization / Sender Name
                  </label>
                  <input
                    type="text"
                    value={orgNameInput}
                    onChange={(e) => setOrgNameInput(e.target.value)}
                    placeholder={settings?.env_defaults.org_name || "e.g. Acme LLC"}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Displayed to signers (&ldquo;From ...&rdquo;) and on auto-typeset documents when
                    an agent does not specify <code>sender_name</code>.
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    Owner Email (Auto-CC on Completed PDFs &amp; Decline Alerts)
                  </label>
                  <input
                    type="email"
                    value={ownerEmailInput}
                    onChange={(e) => setOwnerEmailInput(e.target.value)}
                    placeholder="e.g. owner@example.com"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Automatically receives every finalized signed PDF (with Certificate of
                    Completion attached) and immediate alerts if a signer declines.
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    Default Webhook URL <span className="text-slate-400">(optional)</span>
                  </label>
                  <input
                    type="url"
                    value={webhookUrlInput}
                    onChange={(e) => setWebhookUrlInput(e.target.value)}
                    placeholder="https://hooks.example.com/firma"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Receives JSON POST events for <code>signer.viewed</code>,{" "}
                    <code>signer.signed</code>, <code>signer.declined</code>,{" "}
                    <code>document.completed</code>, and <code>document.voided</code>.
                  </p>
                </div>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <span className="text-[11px] text-slate-400">
                  {settings?.updated_at
                    ? `Last saved ${fmtDate(settings.updated_at)}`
                    : "Using environment defaults"}
                </span>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
                >
                  {savingSettings ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Save Settings
                </button>
              </div>
            </form>

            {/* System & Agent Info Card */}
            <div className="space-y-4 lg:col-span-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                <h3 className="text-sm font-semibold text-slate-900">Infrastructure Status</h3>
                <dl className="mt-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <dt className="text-slate-500">Database</dt>
                    <dd
                      className={`rounded-full px-2.5 py-0.5 font-medium ${
                        settings?.env_defaults.database === "local"
                          ? "bg-amber-50 text-amber-700"
                          : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {settings?.env_defaults.database || "postgres"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-slate-500">PDF Storage</dt>
                    <dd
                      className={`rounded-full px-2.5 py-0.5 font-medium ${
                        settings?.env_defaults.storage === "local"
                          ? "bg-amber-50 text-amber-700"
                          : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {settings?.env_defaults.storage || "postgres"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-slate-500">Resend Email</dt>
                    <dd
                      className={`rounded-full px-2.5 py-0.5 font-medium ${
                        settings?.env_defaults.email_configured
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {settings?.env_defaults.email_configured ? "Configured" : "Not Set"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">From Address</dt>
                    <dd className="truncate font-mono text-[11px] text-slate-700">
                      {settings?.env_defaults.from_email}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                <h3 className="text-sm font-semibold text-slate-900">Agent MCP Endpoint</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Connect any Streamable HTTP MCP client with your Bearer API key.
                </p>
                <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                  <code className="truncate text-xs text-slate-800">
                    {(settings?.env_defaults.base_url || "https://firma.example.com") + "/mcp"}
                  </code>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        "mcp-url",
                        (settings?.env_defaults.base_url || "https://firma.example.com") + "/mcp"
                      )
                    }
                    className="shrink-0 rounded-md p-1 text-slate-500 hover:bg-white hover:text-slate-900"
                    title="Copy MCP URL"
                  >
                    {copiedKey === "mcp-url" ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Void Confirmation Modal */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Void Document</h3>
            <p className="mt-1.5 text-sm text-slate-600">
              Voiding <strong>{voidTarget.title}</strong> permanently disables all signing links for
              this document.
            </p>
            <input
              type="text"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Reason (e.g., Replaced with updated draft)"
              className="mt-3 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === `void:${voidTarget.id}`}
                onClick={handleVoid}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {busyAction === `void:${voidTarget.id}` && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                Confirm Void
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
