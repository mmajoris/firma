import { getConfig } from "@/lib/config";
import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import {
  getSandboxSignerSession,
  isSandboxToken,
  SandboxExpiredError,
} from "@/lib/sandbox";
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

  if (isSandboxToken(token)) {
    if (!getConfig().demoMode) {
      return Response.json({ error: "Signing link not found or invalid." }, { status: 404 });
    }
    try {
      const session = await getSandboxSignerSession(
        token,
        { ip, userAgent, origin: requestOrigin(request) },
        recordView
      );
      if (!session) {
        return Response.json({ error: "Sandbox signing link not found or invalid." }, { status: 404 });
      }
      return Response.json({
        ...session,
        esign_disclosure: {
          version: ESIGN_CONSENT_VERSION,
          text: ESIGN_DISCLOSURE_TEXT,
        },
      });
    } catch (err) {
      if (err instanceof SandboxExpiredError) {
        return Response.json({ error: err.message }, { status: 410 });
      }
      return Response.json(
        { error: err instanceof Error ? err.message : "Could not load sandbox session." },
        { status: 400 }
      );
    }
  }

  if (getConfig().isStatelessDemo) {
    return Response.json(
      { error: "Signing link not found or expired." },
      { status: 404 }
    );
  }

  try {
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
  } catch (err) {
    console.error("[firma] /api/sign/[token] error:", err);
    return Response.json(
      { error: "Unable to load signing session." },
      { status: 500 }
    );
  }
}
