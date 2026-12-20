import { getConfig } from "@/lib/config";
import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import {
  isSandboxToken,
  SandboxExpiredError,
  submitSandboxSignature,
} from "@/lib/sandbox";
import { submitSignature } from "@/lib/service";
import { ZodError } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  try {
    const body = await request.json();
    const { ip, userAgent } = extractClientInfo(request);

    if (isSandboxToken(token)) {
      if (!getConfig().demoMode) {
        return Response.json({ error: "Signing link not found." }, { status: 404 });
      }
      const result = await submitSandboxSignature(token, body, {
        ip,
        userAgent,
        origin: requestOrigin(request),
      });
      return Response.json(result);
    }

    if (getConfig().isStatelessDemo) {
      return Response.json({ error: "Signing link not found." }, { status: 404 });
    }

    const result = await submitSignature(token, body, {
      ip,
      userAgent,
      origin: requestOrigin(request),
    });
    return Response.json(result);
  } catch (err) {
    if (err instanceof SandboxExpiredError) {
      return Response.json({ error: err.message }, { status: 410 });
    }
    if (err instanceof ZodError) {
      return Response.json(
        { error: err.errors[0]?.message || "Invalid signature submission", details: err.flatten() },
        { status: 400 }
      );
    }
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to complete signature" },
      { status: 400 }
    );
  }
}
