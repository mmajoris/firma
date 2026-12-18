import { verifyApiKey } from "@/lib/auth";
import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import { createDocument, listDocumentSummaries } from "@/lib/service";
import type { DocumentStatus } from "@/lib/types";
import { ZodError } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = verifyApiKey(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status ?? 401 });
  }

  try {
    const url = new URL(request.url);
    const status = (url.searchParams.get("status") || undefined) as DocumentStatus | undefined;
    const limit = url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : 50;
    const offset = url.searchParams.get("offset") ? Number(url.searchParams.get("offset")) : 0;

    const result = await listDocumentSummaries(
      { status, limit, offset },
      requestOrigin(request)
    );
    return Response.json(result);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to list documents" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = verifyApiKey(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status ?? 401 });
  }

  try {
    const body = await request.json();
    const { ip, userAgent } = extractClientInfo(request);
    const created = await createDocument(body, {
      ip,
      userAgent,
      origin: requestOrigin(request),
    });
    return Response.json(created, { status: 201 });
  } catch (err) {
    if (err instanceof ZodError) {
      return Response.json(
        { error: "Validation failed", details: err.flatten() },
        { status: 400 }
      );
    }
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to create document" },
      { status: 400 }
    );
  }
}
