import { verifyApiKey } from "@/lib/auth";
import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import { createDocument, listDocumentSummaries } from "@/lib/service";
import type { DocumentStatus } from "@/lib/types";
import { ZodError } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set<DocumentStatus>([
  "pending",
  "in_progress",
  "completed",
  "declined",
  "voided",
  "expired",
]);

export async function GET(request: Request) {
  const auth = verifyApiKey(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status ?? 401 });
  }

  try {
    const url = new URL(request.url);
    const rawStatus = url.searchParams.get("status");
    let status: DocumentStatus | undefined;
    if (rawStatus) {
      if (!VALID_STATUSES.has(rawStatus as DocumentStatus)) {
        return Response.json(
          { error: `Invalid status "${rawStatus}". Must be one of: ${Array.from(VALID_STATUSES).join(", ")}` },
          { status: 400 }
        );
      }
      status = rawStatus as DocumentStatus;
    }

    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 50;
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 50;

    const rawOffset = url.searchParams.get("offset");
    const parsedOffset = rawOffset ? Number.parseInt(rawOffset, 10) : 0;
    const offset = Number.isFinite(parsedOffset) ? Math.max(parsedOffset, 0) : 0;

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
