import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import { getSignerSession } from "@/lib/service";
import { ESIGN_CONSENT_VERSION, ESIGN_DISCLOSURE_TEXT } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const { ip, userAgent } = extractClientInfo(request);
  const url = new URL(request.url);
  const recordView = url.searchParams.get("peek") !== "1";

  const session = await getSignerSession(
    token,
    { ip, userAgent, origin: requestOrigin(request) },
    recordView
  );

  if (!session) {
    return Response.json({ error: "Signing link not found or invalid." }, { status: 404 });
  }

  return Response.json({
    ...session,
    esign_disclosure: {
      version: ESIGN_CONSENT_VERSION,
      text: ESIGN_DISCLOSURE_TEXT,
    },
  });
}
