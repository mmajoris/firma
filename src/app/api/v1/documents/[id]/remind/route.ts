import { verifyApiKey } from "@/lib/auth";
import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import { sendSignerReminder } from "@/lib/service";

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
    const body = (await request.json()) as { signer?: string; email?: string; signer_id?: string };
    const target = body.signer || body.email || body.signer_id;
    if (!target) {
      return Response.json({ error: "Provide signer (email or signer_id)" }, { status: 400 });
    }
    const { ip, userAgent } = extractClientInfo(request);
    const res = await sendSignerReminder(id, target, {
      ip,
      userAgent,
      origin: requestOrigin(request),
    });
    return Response.json(res);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to send reminder" },
      { status: 400 }
    );
  }
}
