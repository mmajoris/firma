import { extractClientInfo, requestOrigin } from "@/lib/crypto";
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
    const result = await submitSignature(token, body, {
      ip,
      userAgent,
      origin: requestOrigin(request),
    });
    return Response.json(result);
  } catch (err) {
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
