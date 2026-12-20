export function getConfig() {
  const baseUrl = (
    process.env.FIRMA_BASE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "http://localhost:3000")
  ).replace(/\/+$/, "");

  const pgCandidates = [
    process.env.DATABASE_URL_POOLED,
    process.env.POSTGRES_PRISMA_URL,
    process.env.POSTGRES_URL,
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL_NON_POOLING,
  ].filter((v): v is string => Boolean(v && v.trim()));

  const databaseUrl =
    pgCandidates.find((v) => v.startsWith("postgres://") || v.startsWith("postgresql://")) || "";

  let fallbackFromHost = "example.com";
  try {
    const parsedHost = new URL(baseUrl).hostname;
    if (parsedHost && parsedHost !== "localhost" && parsedHost !== "127.0.0.1") {
      fallbackFromHost = parsedHost;
    }
  } catch {
    // ignore malformed URL
  }

  const demoMode = process.env.FIRMA_DEMO_MODE === "true";
  const isVercel = Boolean(process.env.VERCEL);
  const apiKey = process.env.FIRMA_API_KEY || "";
  const sandboxApiKey = demoMode
    ? (process.env.FIRMA_SANDBOX_API_KEY || "firma_demo_sandbox").trim()
    : "";
  const sandboxSecret =
    process.env.FIRMA_SANDBOX_SECRET || apiKey || "firma-ephemeral-sandbox-dev-secret";
  const blobAccessEnv = (process.env.FIRMA_BLOB_ACCESS || "").trim().toLowerCase();
  const blobAccess: "private" | "public" | "auto" =
    blobAccessEnv === "private" || blobAccessEnv === "public" ? blobAccessEnv : "auto";
  const isStatelessDemo = demoMode && isVercel && !databaseUrl;
  const storageDriver: "vercel-blob" | "postgres" | "local" = process.env.BLOB_READ_WRITE_TOKEN
    ? "vercel-blob"
    : databaseUrl
      ? "postgres"
      : "local";
  const ephemeralStorageWarning =
    process.env.NODE_ENV === "production" && !isVercel && !databaseUrl && !demoMode;

  return {
    apiKey,
    baseUrl,
    orgName: process.env.FIRMA_ORG_NAME || "Firma",
    ownerEmail: (process.env.FIRMA_OWNER_EMAIL || "").trim().toLowerCase(),
    databaseUrl,
    blobToken: process.env.BLOB_READ_WRITE_TOKEN || "",
    blobAccess,
    storageDriver,
    resendApiKey: process.env.RESEND_API_KEY || "",
    fromEmail: process.env.FIRMA_FROM_EMAIL || `Firma <sign@${fallbackFromHost}>`,
    webhookUrl: process.env.FIRMA_WEBHOOK_URL || "",
    webhookSecret: process.env.FIRMA_WEBHOOK_SECRET || "",
    isVercel,
    demoMode,
    isStatelessDemo,
    ephemeralStorageWarning,
    sandboxApiKey,
    sandboxSecret,
    localDataDir: process.env.FIRMA_LOCAL_DATA_DIR || ".firma-data",
  };
}

export function signingUrlForToken(token: string, requestOrigin?: string): string {
  const base = requestOrigin || getConfig().baseUrl;
  return `${base.replace(/\/+$/, "")}/s/${token}`;
}

export function verifyUrlForDocument(documentId: string, requestOrigin?: string): string {
  const base = requestOrigin || getConfig().baseUrl;
  return `${base.replace(/\/+$/, "")}/verify?id=${encodeURIComponent(documentId)}`;
}
