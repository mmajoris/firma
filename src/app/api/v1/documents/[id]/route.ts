import { verifyApiKey } from "@/lib/auth";
import { requestOrigin } from "@/lib/crypto";
import { getDocumentSummary } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = verifyApiKey(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status ?? 401 });
  }

  try {
    const { id } = await context.params;
    const summary = await getDocumentSummary(id, requestOrigin(request));
    if (!summary) {
      return Response.json({ error: "Document not found" }, { status: 404 });
    }
    return Response.json(summary);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to load document" },
      { status: 500 }
    );
  }
}
