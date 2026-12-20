import { getConfig } from "@/lib/config";
import { isSandboxDocumentId, verifySandboxPublic } from "@/lib/sandbox";
import { verifyDocumentPublic } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id")?.trim() || undefined;
  const sha256 = url.searchParams.get("sha256")?.trim() || undefined;

  if (!id && !sha256) {
    return Response.json(
      { error: "Provide query parameter ?id=doc_... or ?sha256=<64-hex-hash>" },
      { status: 400 }
    );
  }

  const cfg = getConfig();

  // Check active 1-hour public MCP sandbox documents first when demo mode is enabled
  if (cfg.demoMode) {
    const sandboxMatch = verifySandboxPublic({ documentId: id, sha256 });
    if (sandboxMatch) {
      return Response.json(sandboxMatch, { status: 200 });
    }
  }

  // Stateless /demo receipts are never persisted on the server
  if (id?.startsWith("doc_demo_")) {
    return Response.json(
      {
        verified: false,
        matched_by: null,
        hash_matches_signed_pdf: null,
        document: null,
        demo_ephemeral: true,
        message:
          "Stateless /demo documents are never stored on the server. Their receipt only lives in the browser where you signed — drop your downloaded PDF on /verify to compute its local SHA-256 and compare it with Page 3.",
      },
      { status: 404 }
    );
  }

  // Ephemeral MCP sandbox documents expire after 1 hour (or may not exist on a different serverless instance)
  if (isSandboxDocumentId(id)) {
    return Response.json(
      {
        verified: false,
        matched_by: null,
        hash_matches_signed_pdf: null,
        document: null,
        sandbox_ephemeral: true,
        message:
          "Public MCP sandbox documents auto-expire after 1 hour and are not stored permanently. Drop your downloaded PDF on /verify to check its local SHA-256 against the Certificate of Completion.",
      },
      { status: 404 }
    );
  }

  // On a stateless demo deployment (no Postgres configured on Vercel), avoid throwing 500
  if (cfg.demoMode && cfg.isVercel && !cfg.databaseUrl) {
    return Response.json(
      {
        verified: false,
        matched_by: null,
        hash_matches_signed_pdf: null,
        document: null,
        demo_stateless: true,
        message:
          "No matching record found. This public demo runs statelessly without a database — only receipts signed in this browser or active 1-hour MCP sandbox sessions can be looked up here.",
      },
      { status: 404 }
    );
  }

  try {
    const result = await verifyDocumentPublic({ documentId: id, sha256 });
    if (!result.document) {
      return Response.json(
        {
          ...result,
          hash_matches_signed_pdf: null,
          message: "No document matched that Document ID or SHA-256 fingerprint.",
        },
        { status: 404 }
      );
    }
    return Response.json(result, { status: 200 });
  } catch (err) {
    console.error("[firma] /api/verify lookup error:", err);
    return Response.json(
      {
        verified: false,
        matched_by: null,
        hash_matches_signed_pdf: null,
        document: null,
        message:
          cfg.demoMode
            ? "Verification database is not attached on this stateless demo instance."
            : "Verification lookup is temporarily unavailable.",
      },
      { status: cfg.demoMode ? 404 : 503 }
    );
  }
}
