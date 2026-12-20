import { matchSandboxApiKey, verifyApiKey } from "@/lib/auth";
import { getConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { getSandboxEntryById, isSandboxDocumentId } from "@/lib/sandbox";
import { readBlob } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const url = new URL(request.url);
  const type = url.searchParams.get("type") || "signed";

  if (isSandboxDocumentId(id) && getConfig().demoMode) {
    const sandboxAuth = matchSandboxApiKey(request);
    const prodAuth = sandboxAuth ? sandboxAuth : verifyApiKey(request);
    if (!prodAuth.ok) {
      return Response.json({ error: prodAuth.error }, { status: prodAuth.status ?? 401 });
    }
    const entry = getSandboxEntryById(id);
    if (!entry) {
      return Response.json(
        { error: "Sandbox document not found or expired (sandbox documents expire after 1 hour)." },
        { status: 404 }
      );
    }
    const bytes = type === "original" ? entry.originalPdfBytes : entry.signedPdfBytes;
    if (!bytes) {
      return Response.json(
        { error: `Signed PDF not available yet (document status: ${entry.document.status})` },
        { status: 409 }
      );
    }
    const slug =
      entry.document.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 60) || id;

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${slug}-${type === "original" ? "original" : "signed"}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const auth = verifyApiKey(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status ?? 401 });
  }

  const db = getDb();
  const details = await db.getDocumentWithDetails(id);
  if (!details) {
    return Response.json({ error: "Document not found" }, { status: 404 });
  }

  const key =
    type === "original"
      ? details.document.original_pdf_key
      : details.document.signed_pdf_key;

  if (!key) {
    return Response.json(
      { error: `Signed PDF not available yet (document status: ${details.document.status})` },
      { status: 409 }
    );
  }

  const bytes = await readBlob(key);
  const slug =
    details.document.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || id;

  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${slug}-${type === "original" ? "original" : "signed"}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
