import { getConfig } from "@/lib/config";
import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import {
  declineSandboxSignature,
  isSandboxToken,
  SandboxExpiredError,
} from "@/lib/sandbox";
import { declineSignature } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  try {
    const body = (await request.json().catch(() => ({}))) as { reason?: string };
    const { ip, userAgent } = extractClientInfo(request);

    if (isSandboxToken(token)) {
      if (!getConfig().demoMode) {
        return Response.json({ error: "Signing link not found." }, { status: 404 });
      }
      const result = await declineSandboxSignature(token, body.reason || "", {
        ip,
        userAgent,
        origin: requestOrigin(request),
      });
      return Response.json(result);
    }

    if (getConfig().isStatelessDemo) {
      return Response.json({ error: "Signing link not found." }, { status: 404 });
    }

    const result = await declineSignature(token, body.reason || "", {
      ip,
      userAgent,
      origin: requestOrigin(request),
    });
    return Response.json(result);
  } catch (err) {
    if (err instanceof SandboxExpiredError) {
      return Response.json({ error: err.message }, { status: 410 });
    }
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to decline document" },
      { status: 400 }
    );
  }
}
