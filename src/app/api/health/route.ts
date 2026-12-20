import { getConfig } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = getConfig();
  return Response.json({
    ok: true,
    service: "firma",
    version: "1.0.0",
    base_url: cfg.baseUrl,
    database: cfg.databaseUrl ? "postgres" : "local",
    storage: cfg.storageDriver,
    ephemeral_storage_warning: cfg.ephemeralStorageWarning,
    email_configured: Boolean(cfg.resendApiKey),
    webhook_configured: Boolean(cfg.webhookUrl),
    auth_configured: Boolean(cfg.apiKey),
    demo_mode: cfg.demoMode,
    sandbox_mcp_enabled: cfg.demoMode && Boolean(cfg.sandboxApiKey),
  });
}
