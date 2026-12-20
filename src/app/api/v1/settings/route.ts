import { verifyApiKey } from "@/lib/auth";
import { getEffectiveSettings, updateEffectiveSettings } from "@/lib/service";
import { ZodError } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = verifyApiKey(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status ?? 401 });
  }
  try {
    const settings = await getEffectiveSettings();
    return Response.json(settings);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to load settings" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  const auth = verifyApiKey(request);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status ?? 401 });
  }
  try {
    const body = await request.json();
    const updated = await updateEffectiveSettings(body);
    return Response.json(updated);
  } catch (err) {
    if (err instanceof ZodError) {
      return Response.json(
        { error: err.errors[0]?.message || "Invalid settings", details: err.flatten() },
        { status: 400 }
      );
    }
    return Response.json(
      { error: err instanceof Error ? err.message : "Failed to update settings" },
      { status: 400 }
    );
  }
}
