import Link from "next/link";
import { ArrowRight, Bot, ExternalLink, FileSignature, Lock, PenLine, ShieldCheck, Sparkles } from "lucide-react";
import { CopyCodeBlock } from "@/components/CopyCodeBlock";
import { InkSignatureMark } from "@/components/InkSignatureMark";
import { getConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

const GITHUB_REPO_URL = "https://github.com/mmajoris/firma";

function getDisplayBaseUrl(demoMode: boolean): {
  baseUrl: string;
  snippetBaseUrl: string;
  displayHost: string;
} {
  const configured = (process.env.FIRMA_BASE_URL || "").trim().replace(/\/+$/, "");
  const baseUrl = configured && !configured.includes("localhost") ? configured : "https://firma-open.com";
  let displayHost = "firma-open.com";
  try {
    displayHost = new URL(baseUrl).host || displayHost;
  } catch {
    // keep fallback
  }
  const snippetBaseUrl = demoMode ? "https://your-firma-domain.com" : baseUrl;
  return { baseUrl, snippetBaseUrl, displayHost };
}

const DOC_SECTIONS = [
  { id: "how-it-works", label: "How it works" },
  { id: "mcp", label: "Connect via MCP" },
  { id: "tools", label: "MCP tools" },
  { id: "rest-api", label: "REST & webhooks" },
  { id: "legal", label: "Legal & verification" },
];

export default function HomePage() {
  const { demoMode, sandboxApiKey } = getConfig();
  const { baseUrl, snippetBaseUrl, displayHost } = getDisplayBaseUrl(demoMode);

  const SANDBOX_MCP_JSON_SNIPPET = `{
  "mcpServers": {
    "firma-sandbox": {
      "url": "${baseUrl}/mcp",
      "headers": {
        "Authorization": "Bearer ${sandboxApiKey || "firma_demo_sandbox"}"
      }
    }
  }
}`;

  const SANDBOX_CLAUDE_CLI_SNIPPET = `claude mcp add --transport http firma-sandbox ${baseUrl}/mcp \\
  --header "Authorization: Bearer ${sandboxApiKey || "firma_demo_sandbox"}"`;

  const MCP_JSON_SNIPPET = `{
  "mcpServers": {
    "firma": {
      "url": "${snippetBaseUrl}/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_FIRMA_API_KEY"
      }
    }
  }
}`;

  const CLAUDE_CLI_SNIPPET = `claude mcp add --transport http firma ${snippetBaseUrl}/mcp \\
  --header "Authorization: Bearer YOUR_FIRMA_API_KEY"`;

  const CURL_CREATE_SNIPPET = `curl -sS -X POST ${snippetBaseUrl}/api/v1/documents \\
  -H "Authorization: Bearer YOUR_FIRMA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Mutual Non-Disclosure Agreement",
    "description": "Please review and sign before kickoff.",
    "markdown": "# Mutual NDA\\n\\nEach party agrees to keep confidential information private...",
    "sender_name": "Acme LLC",
    "signers": [
      { "name": "Jane Doe", "email": "jane@example.com", "role": "Client" }
    ]
  }'`;

  const WEBHOOK_SNIPPET = `{
  "event": "document.completed",
  "timestamp": "2026-12-02T15:04:05.000Z",
  "data": {
    "document_id": "doc_...",
    "title": "Mutual Non-Disclosure Agreement",
    "original_pdf_sha256": "...",
    "signed_pdf_sha256": "...",
    "verify_url": "${snippetBaseUrl}/verify?id=doc_..."
  }
}`;

  const MCP_TOOLS = [
    {
      name: "create_document",
      args: "title, signers[], markdown | html | pdf_base64 | pdf_url",
      desc: "Creates a document, auto-typesets Markdown/HTML to US Letter PDF if needed, emails active signers, and returns unique signing links.",
    },
    {
      name: "list_documents",
      args: "status?, limit?, offset?",
      desc: "Lists documents filtered by pending, in_progress, completed, declined, voided, or expired.",
    },
    {
      name: "get_document",
      args: "document_id",
      desc: "Returns full signer statuses, timestamps, SHA-256 hashes, audit events, and cryptographic chain verification.",
    },
    {
      name: "get_signing_links",
      args: "document_id",
      desc: `Returns each signer's current status and unique ${snippetBaseUrl}/s/<token> URL.`,
    },
    {
      name: "send_reminder",
      args: "document_id, signer",
      desc: "Re-sends the signing invitation email to a pending or viewed signer and returns their signing link.",
    },
    {
      name: "void_document",
      args: "document_id, reason",
      desc: "Voids an active (non-completed) document and records the reason in the audit trail.",
    },
    {
      name: "get_signed_pdf",
      args: "document_id, include_base64?",
      desc: "Returns the finalized signed PDF download URL, SHA-256 fingerprint, verification URL, and optional base64 bytes.",
    },
    {
      name: "verify_document",
      args: "document_id | sha256",
      desc: "Verifies a document ID or 64-char SHA-256 hash against the sealed record and hash-chained audit trail.",
    },
  ];
  return (
    <div className="flex min-h-screen flex-col bg-[#f5f5f3]">
      <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
              F
            </span>
            <span className="text-base font-semibold tracking-tight text-slate-900">Firma</span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            {demoMode && (
              <Link
                href="/demo"
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:text-slate-900"
              >
                Live Demo
              </Link>
            )}
            <a
              href="#docs"
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:text-slate-900"
            >
              Docs
            </a>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:text-slate-900"
            >
              GitHub
              <ExternalLink className="h-3 w-3" />
            </a>
            <Link
              href="/verify"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Verify a Document
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-14 sm:px-6 sm:py-16">
        {/* Hero: Left Copy + Right Inkling-Style Kinetic Signature Mark */}
        <section className="grid grid-cols-1 items-center gap-10 md:grid-cols-12 md:gap-8">
          <div className="md:col-span-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
              <Bot className="h-3.5 w-3.5 text-slate-900" />
              {demoMode
                ? `Open-Source Agent-First E-Signatures · ${displayHost}`
                : `Agent-First Electronic Signatures · ${displayHost}`}
            </div>

            <h1 className="mt-5 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
              Legally binding signatures, zero friction.
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
              Firma prepares, delivers, and seals legally binding electronic agreements via MCP and
              REST — giving signers a fast, trustworthy signing experience with cryptographic proof
              of integrity.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              {demoMode ? (
                <>
                  <Link
                    href="/demo"
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800"
                  >
                    <PenLine className="h-4 w-4" />
                    Try Live Signing Demo
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <a
                    href="#mcp"
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-semibold text-slate-800 transition hover:border-slate-300 hover:text-slate-900"
                  >
                    <Bot className="h-4 w-4 text-slate-900" />
                    Try Public MCP Sandbox
                  </a>
                  <Link
                    href="/verify"
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900"
                  >
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    Verify a Signed PDF
                  </Link>
                  <a
                    href={GITHUB_REPO_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900"
                  >
                    Self-Host on GitHub
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </>
              ) : (
                <>
                  <Link
                    href="/verify"
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800"
                  >
                    Verify a Signed PDF
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <a
                    href="#mcp"
                    className="rounded-xl border border-slate-200 bg-white px-4 py-3 font-mono text-xs text-slate-600 transition hover:border-slate-300 hover:text-slate-900"
                  >
                    MCP Endpoint: <span className="font-semibold text-slate-900">/mcp</span>
                  </a>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center justify-center md:col-span-4 md:justify-end">
            <InkSignatureMark />
          </div>
        </section>

        {/* Three Pillar Cards */}
        <section className="mt-14 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-900">
              <FileSignature className="h-4 w-4" />
            </div>
            <h2 className="mt-3.5 text-sm font-semibold text-slate-900">
              ESIGN Act &amp; UETA Compliant
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Captures explicit electronic signature consent, right-to-decline, signer intent, IP
              address, and UTC timestamps on every execution.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-900">
              <Lock className="h-4 w-4" />
            </div>
            <h2 className="mt-3.5 text-sm font-semibold text-slate-900">
              Tamper-Evident Audit Certificate
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Flattens signatures directly into the PDF and appends a hash-chained Certificate of
              Completion sealed with SHA-256 fingerprints.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-900">
              <Bot className="h-4 w-4" />
            </div>
            <h2 className="mt-3.5 text-sm font-semibold text-slate-900">
              Built for AI Agents (MCP)
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Upload PDFs or auto-typeset Markdown/HTML agreements over Streamable HTTP MCP, collect
              signing links, and receive webhooks on completion.
            </p>
          </div>
        </section>

        {/* Editorial Documentation */}
        <section id="docs" className="mt-20 border-t border-slate-200/90 pt-14">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
            {/* Minimal Sticky Left Index (Inkling-inspired) */}
            <aside className="lg:col-span-3">
              <div className="lg:sticky lg:top-24">
                <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  Documentation
                </div>
                <nav className="mt-3 flex flex-wrap gap-2 lg:flex-col lg:gap-1">
                  {DOC_SECTIONS.map((sec) => (
                    <a
                      key={sec.id}
                      href={`#${sec.id}`}
                      className="rounded-md px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-white hover:text-slate-900 lg:px-2"
                    >
                      {sec.label}
                    </a>
                  ))}
                </nav>
              </div>
            </aside>

            {/* Documentation Body */}
            <div className="space-y-14 lg:col-span-9">
              {/* 1. How It Works */}
              <div id="how-it-works" className="scroll-mt-24">
                <h2 className="text-xl font-semibold tracking-tight text-slate-900">
                  How Firma works
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Firma separates document orchestration (handled by your AI agents over MCP or
                  REST) from document execution (a fast, zero-account web page for human signers).
                </p>

                <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="font-mono text-[11px] font-semibold text-slate-400">01</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">Prepare</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      An agent calls <code className="font-mono">create_document</code> with
                      Markdown, HTML, or an existing PDF. Firma typesets and hashes the original PDF
                      with SHA-256.
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="font-mono text-[11px] font-semibold text-slate-400">02</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">Sign</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Each signer receives an email invite with a unique 256-bit link (
                      <code className="font-mono">/s/&lt;token&gt;</code>), reviews the rendered
                      PDF, checks ESIGN consent, and types or draws their signature.
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="font-mono text-[11px] font-semibold text-slate-400">03</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">Seal</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Once all signers finish, Firma flattens all signatures, appends the Execution
                      Page &amp; Certificate of Completion, emails the signed PDF to all parties,
                      and fires webhooks.
                    </p>
                  </div>
                </div>
              </div>

              {/* 2. Connect via MCP */}
              <div id="mcp" className="scroll-mt-24 border-t border-slate-200/80 pt-10">
                <h2 className="text-xl font-semibold tracking-tight text-slate-900">
                  Connect via MCP
                </h2>

                {demoMode ? (
                  <>
                    <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/70 p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-950">
                          <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                          Public MCP Sandbox — Try in 60 Seconds (No Deploy Needed)
                        </div>
                        <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-medium text-amber-900 ring-1 ring-amber-200">
                          1h TTL · No emails sent
                        </span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-amber-950/90">
                        Connect Claude Code, Cursor, Antigravity, or Windsurf directly to{" "}
                        <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">
                          {baseUrl}/mcp
                        </code>{" "}
                        using the published demo key{" "}
                        <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">
                          {sandboxApiKey || "firma_demo_sandbox"}
                        </code>
                        . Sandbox documents auto-expire after 1 hour, emails &amp; webhooks are
                        disabled, and signing links work immediately in your browser.
                      </p>

                      <div className="mt-3.5 space-y-3">
                        <CopyCodeBlock
                          label="mcp_config.json (Public Sandbox)"
                          code={SANDBOX_MCP_JSON_SNIPPET}
                        />
                        <CopyCodeBlock
                          label="Claude Code CLI (Public Sandbox)"
                          code={SANDBOX_CLAUDE_CLI_SNIPPET}
                        />
                      </div>

                      <p className="mt-3 text-[11px] leading-relaxed text-amber-900/80">
                        Tip: append any suffix (e.g.{" "}
                        <code className="font-mono">
                          {sandboxApiKey || "firma_demo_sandbox"}_yourname
                        </code>
                        ) to isolate your <code className="font-mono">list_documents</code> view.
                        Once connected, tell your agent:{" "}
                        <em>
                          &ldquo;Create an NDA on firma-sandbox for Jane Doe (jane@example.com) and
                          give me the signing link.&rdquo;
                        </em>
                      </p>
                    </div>

                    <p className="mt-6 text-sm leading-relaxed text-slate-600">
                      Ready for real agreements? Deploy Firma to your own Vercel account with
                      Postgres + Blob, then point your MCP client at your private instance with{" "}
                      <code className="font-mono text-xs">FIRMA_API_KEY</code>:
                    </p>
                    <div className="mt-3 space-y-3">
                      <CopyCodeBlock label="mcp_config.json (Self-Hosted)" code={MCP_JSON_SNIPPET} />
                      <CopyCodeBlock label="Claude Code CLI (Self-Hosted)" code={CLAUDE_CLI_SNIPPET} />
                    </div>
                  </>
                ) : (
                  <>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">
                      Firma exposes a stateless{" "}
                      <strong className="font-medium text-slate-900">Streamable HTTP MCP</strong>{" "}
                      server at{" "}
                      <code className="rounded bg-white px-1.5 py-0.5 font-mono text-xs">
                        {snippetBaseUrl}/mcp
                      </code>{" "}
                      authenticated with a Bearer token (
                      <code className="font-mono text-xs">FIRMA_API_KEY</code>). Add it to
                      Antigravity, Claude Code, Cursor, or Windsurf:
                    </p>

                    <div className="mt-4 space-y-3">
                      <CopyCodeBlock label="mcp_config.json" code={MCP_JSON_SNIPPET} />
                      <CopyCodeBlock label="Claude Code CLI" code={CLAUDE_CLI_SNIPPET} />
                    </div>

                    <p className="mt-3 text-xs leading-relaxed text-slate-500">
                      Once connected, you can instruct your agent in plain English — e.g.{" "}
                      <em>
                        &ldquo;Put this NDA on Firma for Jane Doe (jane@example.com) to sign&rdquo;
                      </em>{" "}
                      or{" "}
                      <em>
                        &ldquo;Check if Jane signed on Firma and download the sealed PDF.&rdquo;
                      </em>
                    </p>
                  </>
                )}
              </div>

              {/* 3. MCP Tools */}
              <div id="tools" className="scroll-mt-24 border-t border-slate-200/80 pt-10">
                <h2 className="text-xl font-semibold tracking-tight text-slate-900">
                  MCP tool reference
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Omit <code className="font-mono text-xs">fields</code> for the default{" "}
                  <strong className="font-medium text-slate-900">Execution &amp; Signature Page</strong>{" "}
                  mode (zero coordinates needed), or pass normalized{" "}
                  <code className="font-mono text-xs">0..1</code> page coordinates to place
                  signature, initials, date, text, and checkbox fields directly on existing PDF
                  pages. Set <code className="font-mono text-xs">sequential_signing: true</code> to
                  enforce signing order.
                </p>

                <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">Tool</th>
                          <th className="px-4 py-2.5 font-semibold">Key Arguments</th>
                          <th className="px-4 py-2.5 font-semibold">Description</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {MCP_TOOLS.map((tool) => (
                          <tr key={tool.name} className="align-top">
                            <td className="px-4 py-3 font-mono font-semibold whitespace-nowrap text-slate-900">
                              {tool.name}
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                              {tool.args}
                            </td>
                            <td className="px-4 py-3 leading-relaxed text-slate-600">
                              {tool.desc}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* 4. REST API & Webhooks */}
              <div id="rest-api" className="scroll-mt-24 border-t border-slate-200/80 pt-10">
                <h2 className="text-xl font-semibold tracking-tight text-slate-900">
                  REST API &amp; webhooks
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Every MCP capability is backed by a clean JSON REST API under{" "}
                  <code className="font-mono text-xs">/api/v1/documents</code>. For PDFs larger than
                  3 MB, pass <code className="font-mono text-xs">pdf_url</code> instead of{" "}
                  <code className="font-mono text-xs">pdf_base64</code>.
                </p>

                <div className="mt-4 space-y-4">
                  <CopyCodeBlock label="POST /api/v1/documents" code={CURL_CREATE_SNIPPET} />

                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="text-xs font-semibold text-slate-900">Endpoints</div>
                    <ul className="mt-2.5 space-y-1.5 font-mono text-xs text-slate-600">
                      <li>
                        <span className="font-semibold text-slate-900">GET</span>{" "}
                        /api/v1/documents — list documents (optional ?status=)
                      </li>
                      <li>
                        <span className="font-semibold text-slate-900">GET</span>{" "}
                        /api/v1/documents/:id — status, signers, hashes, audit trail
                      </li>
                      <li>
                        <span className="font-semibold text-slate-900">GET</span>{" "}
                        /api/v1/documents/:id/pdf — download signed PDF (?type=original for
                        unsigned)
                      </li>
                      <li>
                        <span className="font-semibold text-slate-900">POST</span>{" "}
                        /api/v1/documents/:id/remind — re-send invite email
                      </li>
                      <li>
                        <span className="font-semibold text-slate-900">POST</span>{" "}
                        /api/v1/documents/:id/void — void an active document
                      </li>
                      <li>
                        <span className="font-semibold text-slate-900">GET</span>{" "}
                        /api/health — public health &amp; configuration status
                      </li>
                    </ul>
                  </div>

                  <div>
                    <p className="mb-2 text-xs leading-relaxed text-slate-600">
                      Pass <code className="font-mono">webhook_url</code> per document (or set a
                      default in{" "}
                      {demoMode ? (
                        <code className="font-mono">/admin</code>
                      ) : (
                        <Link href="/admin" className="underline">
                          /admin
                        </Link>
                      )}
                      ) to receive
                      signed JSON POST callbacks (<code className="font-mono">signer.viewed</code>,{" "}
                      <code className="font-mono">signer.signed</code>,{" "}
                      <code className="font-mono">signer.declined</code>,{" "}
                      <code className="font-mono">document.completed</code>,{" "}
                      <code className="font-mono">document.voided</code>) with{" "}
                      <code className="font-mono">X-Firma-Signature: sha256=...</code> when{" "}
                      <code className="font-mono">FIRMA_WEBHOOK_SECRET</code> is set.
                    </p>
                    <CopyCodeBlock label="Webhook payload" code={WEBHOOK_SNIPPET} />
                  </div>
                </div>
              </div>

              {/* 5. Legal & Verification */}
              <div id="legal" className="scroll-mt-24 border-t border-slate-200/80 pt-10">
                <h2 className="text-xl font-semibold tracking-tight text-slate-900">
                  Legal compliance &amp; verification
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Firma implements the four statutory requirements of the{" "}
                  <strong className="font-medium text-slate-900">
                    U.S. ESIGN Act (15 U.S.C. § 7001)
                  </strong>{" "}
                  and the <strong className="font-medium text-slate-900">UETA</strong>:
                </p>

                <ul className="mt-4 space-y-2.5 text-xs leading-relaxed text-slate-600">
                  <li className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                    <strong className="font-semibold text-slate-900">Intent &amp; Consent:</strong>{" "}
                    Every signer reviews the full rendered PDF, explicitly checks the versioned
                    ESIGN disclosure (with an explicit right-to-decline flow), and adopts a drawn or
                    typed signature.
                  </li>
                  <li className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                    <strong className="font-semibold text-slate-900">
                      Attribution &amp; Hash-Chained Audit Trail:
                    </strong>{" "}
                    Each lifecycle event records UTC timestamp, IP address, User-Agent, and actor
                    metadata chained via canonical SHA-256 hashes (
                    <code className="font-mono">prev_hash → event_hash</code>).
                  </li>
                  <li className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                    <strong className="font-semibold text-slate-900">
                      Tamper-Evident Sealing &amp; Zero-Upload Verification:
                    </strong>{" "}
                    Signatures are permanently flattened into the PDF alongside a formal Certificate
                    of Completion. Anyone can drop a signed PDF into{" "}
                    <Link href="/verify" className="font-medium text-slate-900 underline">
                      /verify
                    </Link>{" "}
                    to hash it locally in the browser (the document never leaves their device) and
                    prove zero post-signing alteration.
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="mt-12 border-t border-slate-200/80 bg-white/70">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-5 text-xs text-slate-500 sm:px-6">
          <span>Firma · {displayHost}</span>
          <div className="flex items-center gap-4">
            <span>SHA-256 Sealed Electronic Signatures</span>
            {demoMode && (
              <Link href="/demo" className="transition hover:text-slate-800">
                Live Demo
              </Link>
            )}
            <Link href="/verify" className="transition hover:text-slate-800">
              Verify
            </Link>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="transition hover:text-slate-800"
            >
              GitHub
            </a>
            {!demoMode && (
              <Link href="/admin" className="text-slate-400 transition hover:text-slate-800">
                Admin
              </Link>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
