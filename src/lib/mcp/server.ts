import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDb } from "../db";
import {
  createSandboxDocument,
  getSandboxDocumentSummary,
  getSandboxEntryById,
  listSandboxDocumentSummaries,
  sendSandboxReminder,
  verifySandboxPublic,
  voidSandboxDocument,
} from "../sandbox";
import {
  createDocument,
  createFieldInputSchema,
  createSignerInputSchema,
  getDocumentSummary,
  listDocumentSummaries,
  sendSignerReminder,
  verifyDocumentPublic,
  voidDocument,
  type RequestContext,
} from "../service";
import { readBlob } from "../storage";

function jsonResult(data: unknown, isError = false) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
    isError,
  };
}

export function createFirmaMcpServer(
  ctx: RequestContext,
  options: { sandboxScope?: string } = {}
): McpServer {
  const isSandbox = Boolean(options.sandboxScope);
  const sandboxScope = options.sandboxScope || "";

  const server = new McpServer({
    name: "firma",
    version: "1.0.0",
  });

  server.tool(
    "create_document",
    "Create a legally binding e-signature document from Markdown, HTML, a base64-encoded PDF, or a PDF URL. Returns unique signing links for every signer and optionally emails invites if Resend is configured.",
    {
      title: z.string().min(1).describe("Document title shown to signers and on the Certificate of Completion"),
      description: z.string().optional().describe("Optional short message or instructions shown to signers"),
      markdown: z.string().optional().describe("Markdown document body to auto-typeset into a clean legal PDF"),
      html: z.string().optional().describe("HTML document body to auto-typeset into a clean legal PDF"),
      pdf_base64: z.string().optional().describe("Base64-encoded existing PDF file"),
      pdf_url: z.string().url().optional().describe("Publicly accessible URL to an existing PDF file"),
      signers: z
        .array(createSignerInputSchema)
        .min(1)
        .describe("One or more signers ({ name, email, role?, signing_order? })"),
      fields: z
        .array(createFieldInputSchema)
        .optional()
        .describe(
          "Optional placed fields on PDF pages (normalized 0..1 coordinates from top-left). Omit to use the automatic Execution & Signature Page."
        ),
      sequential_signing: z
        .boolean()
        .optional()
        .describe("If true, signers sign strictly in ascending signing_order"),
      sender_name: z.string().optional().describe("Sender display name"),
      sender_email: z.string().email().optional().describe("Sender email (also receives completed PDF if Resend is enabled)"),
      webhook_url: z.string().url().optional().describe("Optional webhook URL notified on signer.viewed, signer.signed, signer.declined, and document.completed"),
      expires_in_days: z.number().min(1).max(365).optional().describe("Optional expiration in days"),
      send_email: z.boolean().optional().describe("Whether to email invite links via Resend (defaults to true if RESEND_API_KEY is configured)"),
      metadata: z.record(z.unknown()).optional().describe("Arbitrary metadata stored with the document"),
    },
    async (args) => {
      try {
        const result = isSandbox
          ? await createSandboxDocument(args, sandboxScope, ctx)
          : await createDocument(args, ctx);
        return jsonResult(result);
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    }
  );

  server.tool(
    "list_documents",
    "List Firma e-signature documents with their statuses, signers, signing links, and completion hashes.",
    {
      status: z
        .enum(["pending", "in_progress", "completed", "declined", "voided", "expired"])
        .optional()
        .describe("Optional filter by document status"),
      limit: z.number().int().min(1).max(100).optional().describe("Max documents to return (default 25)"),
      offset: z.number().int().min(0).optional().describe("Pagination offset"),
    },
    async (args) => {
      try {
        const res = isSandbox
          ? listSandboxDocumentSummaries(
              sandboxScope,
              { status: args.status, limit: args.limit ?? 25, offset: args.offset ?? 0 },
              ctx.origin
            )
          : await listDocumentSummaries(
              { status: args.status, limit: args.limit ?? 25, offset: args.offset ?? 0 },
              ctx.origin
            );
        return jsonResult(res);
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    }
  );

  server.tool(
    "get_document",
    "Get full details of a document including signer statuses, signing links, SHA-256 hashes, audit trail, and download URLs.",
    {
      document_id: z.string().min(1).describe("Firma document ID (e.g., doc_...)"),
    },
    async ({ document_id }) => {
      try {
        const summary = isSandbox
          ? getSandboxDocumentSummary(document_id, ctx.origin)
          : await getDocumentSummary(document_id, ctx.origin);
        if (!summary) {
          return jsonResult(
            {
              error: isSandbox
                ? `Sandbox document not found or expired: ${document_id} (sandbox documents expire after 1 hour and live in instance memory).`
                : `Document not found: ${document_id}`,
            },
            true
          );
        }
        return jsonResult(summary);
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    }
  );

  server.tool(
    "get_signing_links",
    "Return all signer statuses and unique signing URLs for a document.",
    {
      document_id: z.string().min(1).describe("Firma document ID (e.g., doc_...)"),
    },
    async ({ document_id }) => {
      try {
        const summary = isSandbox
          ? getSandboxDocumentSummary(document_id, ctx.origin)
          : await getDocumentSummary(document_id, ctx.origin);
        if (!summary) {
          return jsonResult(
            {
              error: isSandbox
                ? `Sandbox document not found or expired: ${document_id}`
                : `Document not found: ${document_id}`,
            },
            true
          );
        }
        return jsonResult({
          document_id: summary.id,
          title: summary.title,
          status: summary.status,
          ...(isSandbox ? { sandbox: true } : {}),
          signers: summary.signers.map((s) => ({
            id: s.id,
            name: s.name,
            email: s.email,
            role: s.role,
            status: s.status,
            signing_order: s.signing_order,
            signing_url: s.signing_url,
          })),
        });
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    }
  );

  server.tool(
    "send_reminder",
    "Re-send a signing invitation email (if Resend is configured) and return the signer's active signing link.",
    {
      document_id: z.string().min(1).describe("Firma document ID"),
      signer: z.string().min(1).describe("Signer email address or signer ID (sgn_...)"),
    },
    async ({ document_id, signer }) => {
      try {
        const res = isSandbox
          ? sendSandboxReminder(document_id, signer, ctx)
          : await sendSignerReminder(document_id, signer, ctx);
        return jsonResult(res);
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    }
  );

  server.tool(
    "void_document",
    "Void an active (non-completed) document so signers can no longer sign it.",
    {
      document_id: z.string().min(1).describe("Firma document ID"),
      reason: z.string().min(1).max(500).describe("Reason for voiding the document"),
    },
    async ({ document_id, reason }) => {
      try {
        const res = isSandbox
          ? voidSandboxDocument(document_id, reason, ctx)
          : await voidDocument(document_id, reason, ctx);
        return jsonResult(res);
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    }
  );

  server.tool(
    "get_signed_pdf",
    "Retrieve the finalized executed PDF (including flattened signatures and appended Certificate of Completion) as a download URL and optionally base64 bytes.",
    {
      document_id: z.string().min(1).describe("Firma document ID"),
      include_base64: z
        .boolean()
        .optional()
        .describe("If true, embeds the full base64-encoded PDF bytes in the response (default false)"),
    },
    async ({ document_id, include_base64 }) => {
      try {
        if (isSandbox) {
          const entry = getSandboxEntryById(document_id);
          if (!entry) {
            return jsonResult(
              { error: `Sandbox document not found or expired: ${document_id}` },
              true
            );
          }
          if (!entry.signedPdfBytes) {
            return jsonResult(
              {
                error: `Document ${document_id} is not completed yet (current status: ${entry.document.status}).`,
                status: entry.document.status,
                sandbox: true,
              },
              true
            );
          }
          const summary = getSandboxDocumentSummary(document_id, ctx.origin);
          return jsonResult({
            sandbox: true,
            document_id,
            title: entry.document.title,
            status: entry.document.status,
            completed_at: entry.document.completed_at,
            signed_pdf_sha256: entry.document.signed_pdf_sha256,
            download_signed_url: summary?.download_signed_url,
            verify_url: summary?.verify_url,
            ...(include_base64 ? { pdf_base64: entry.signedPdfBytes.toString("base64") } : {}),
          });
        }

        const db = getDb();
        const details = await db.getDocumentWithDetails(document_id);
        if (!details) return jsonResult({ error: `Document not found: ${document_id}` }, true);
        if (!details.document.signed_pdf_key) {
          return jsonResult(
            {
              error: `Document ${document_id} is not completed yet (current status: ${details.document.status}).`,
              status: details.document.status,
            },
            true
          );
        }

        const summary = await getDocumentSummary(document_id, ctx.origin);
        let pdfBase64: string | undefined;
        if (include_base64) {
          const bytes = await readBlob(details.document.signed_pdf_key);
          pdfBase64 = bytes.toString("base64");
        }

        return jsonResult({
          document_id,
          title: details.document.title,
          status: details.document.status,
          completed_at: details.document.completed_at,
          signed_pdf_sha256: details.document.signed_pdf_sha256,
          download_signed_url: summary?.download_signed_url,
          verify_url: summary?.verify_url,
          ...(pdfBase64 ? { pdf_base64: pdfBase64 } : {}),
        });
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    }
  );

  server.tool(
    "verify_document",
    "Verify a document's authenticity, SHA-256 fingerprint, signer records, and cryptographic audit chain integrity.",
    {
      document_id: z.string().optional().describe("Firma document ID (doc_...)"),
      sha256: z.string().optional().describe("64-character hex SHA-256 hash of a PDF to verify"),
    },
    async ({ document_id, sha256 }) => {
      try {
        if (!document_id && !sha256) {
          return jsonResult({ error: "Provide either document_id or sha256." }, true);
        }
        if (isSandbox) {
          const res = verifySandboxPublic({ documentId: document_id, sha256 });
          if (!res) {
            return jsonResult({
              verified: false,
              matched_by: null,
              document: null,
              sandbox: true,
              message:
                "No active sandbox document matched (sandbox documents expire after 1 hour).",
            });
          }
          return jsonResult(res);
        }
        const res = await verifyDocumentPublic({ documentId: document_id, sha256 });
        return jsonResult(res);
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    }
  );

  return server;
}
