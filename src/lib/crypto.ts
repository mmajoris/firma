import crypto from "node:crypto";

export function generateId(prefix: "doc" | "sgn" | "fld" | "evt"): string {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

export function generateSigningToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function sha256Hex(data: Buffer | Uint8Array | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function canonicalizeJson(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalizeJson);
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    sorted[key] = canonicalizeJson((value as Record<string, unknown>)[key]);
  }
  return sorted;
}

export function computeAuditEventHash(params: {
  id: string;
  document_id: string;
  signer_id: string | null;
  event_type: string;
  actor_name: string | null;
  actor_email: string | null;
  ip_address: string | null;
  user_agent: string | null;
  details: Record<string, unknown>;
  prev_hash: string | null;
  created_at: string;
}): string {
  const payload = JSON.stringify(
    canonicalizeJson({
      id: params.id,
      document_id: params.document_id,
      signer_id: params.signer_id,
      event_type: params.event_type,
      actor_name: params.actor_name,
      actor_email: params.actor_email,
      ip_address: params.ip_address,
      user_agent: params.user_agent,
      details: params.details,
      prev_hash: params.prev_hash,
      created_at: params.created_at,
    })
  );
  return sha256Hex(payload);
}

export function hmacSha256Hex(secret: string, body: string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function extractClientInfo(request: Request): {
  ip: string;
  userAgent: string;
} {
  const forwarded = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");
  const cfIp = request.headers.get("cf-connecting-ip");
  const ip =
    (cfIp || (forwarded ? forwarded.split(",")[0]?.trim() : "") || realIp || "unknown").slice(
      0,
      128
    );
  const userAgent = (request.headers.get("user-agent") || "unknown").slice(0, 512);
  return { ip, userAgent };
}

export function requestOrigin(request: Request): string | undefined {
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!host) return undefined;
  const proto = request.headers.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
