import { extractClientInfo } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { readBlob } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const db = getDb();
  const found = await db.getSignerByToken(token);
  if (!found) {
    return Response.json({ error: "Signing link not found." }, { status: 404 });
  }

  const { document, signer } = found;
  const url = new URL(request.url);
  const wantDownload = url.searchParams.get("download") === "1";
  const wantOriginal = url.searchParams.get("type") === "original";

  const useSigned = !wantOriginal && Boolean(document.signed_pdf_key);
  const key = useSigned ? document.signed_pdf_key! : document.original_pdf_key;
  const bytes = await readBlob(key);

  if (wantDownload) {
    const { ip, userAgent } = extractClientInfo(request);
    await db.appendAuditEvent({
      document_id: document.id,
      signer_id: signer.id,
      event_type: "document.downloaded",
      actor_name: signer.signed_name || signer.name,
      actor_email: signer.email,
      ip_address: ip,
      user_agent: userAgent,
      details: { file: useSigned ? "signed_pdf" : "original_pdf" },
    });
  }

  const slug =
    document.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || document.id;

  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": wantDownload
        ? `attachment; filename="${slug}-${useSigned ? "signed" : "original"}.pdf"`
        : `inline; filename="${slug}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
