import { verifyApiKey } from "@/lib/auth";
import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import { voidDocument } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = verifyApiKey(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status ?? 401 });
  }

  try {
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { reason?: string };
    const { ip, userAgent } = extractClientInfo(request);
    const updated = await voidDocument(id, body.reason || "Voided via API", {
      ip,
      userAgent,
      origin: requestOrigin(request),
    });
    return Response.json(updated);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to void document" },
      { status: 400 }
    );
  }
}
