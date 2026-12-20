import dns from "node:dns/promises";
import net from "node:net";

const MAX_REDIRECTS = 4;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIPv4(ip)) {
    return isPrivateIpv4(ip);
  }
  if (net.isIPv6(ip)) {
    if (ip === "::" || ip === "::1") return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:169.254.169.254)
    const mappedMatch = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedMatch) {
      return isPrivateIpv4(mappedMatch[1]);
    }
    // IPv4-mapped hex form ::ffff:7f00:1
    const hexMapped = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const hi = parseInt(hexMapped[1], 16);
      const lo = parseInt(hexMapped[2], 16);
      const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateIpv4(v4);
    }
    // Unique local (fc00::/7) and link-local (fe80::/10) and multicast (ff00::/8)
    const firstWord = parseInt(ip.split(":")[0] || "0", 16);
    if ((firstWord & 0xfe00) === 0xfc00) return true;
    if ((firstWord & 0xffc0) === 0xfe80) return true;
    if ((firstWord & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

export function isPrivateHostnameLiteral(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "metadata.google.internal"
  ) {
    return true;
  }
  if (net.isIP(h)) {
    return isPrivateIp(h);
  }
  return false;
}

/**
 * Validates that an outbound URL (pdf_url or webhook_url) uses http/https and does not
 * resolve to loopback, link-local/cloud metadata, or RFC1918 private network addresses.
 * Set FIRMA_ALLOW_PRIVATE_URLS=true to opt in for private self-hosted networks.
 */
export async function assertSafeOutboundUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL format.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}". Use http:// or https://.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed.");
  }

  if (process.env.FIRMA_ALLOW_PRIVATE_URLS === "true") {
    return parsed;
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  if (isPrivateHostnameLiteral(hostname)) {
    throw new Error(
      "URLs targeting localhost, private networks, or cloud metadata endpoints are blocked."
    );
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Could not resolve hostname: ${hostname}`);
  }

  if (addresses.length === 0) {
    throw new Error(`Hostname did not resolve to any IP address: ${hostname}`);
  }

  for (const addr of addresses) {
    if (isPrivateIp(addr.address)) {
      throw new Error(
        "URLs resolving to private, loopback, or link-local IP addresses are blocked."
      );
    }
  }

  return parsed;
}

/**
 * Fetches an external PDF safely with SSRF checks on every redirect hop,
 * strict timeout, and streaming byte cap to prevent OOM or metadata attacks.
 */
export async function fetchSafePdf(
  rawUrl: string,
  options: { maxBytes?: number; timeoutMs?: number } = {}
): Promise<Uint8Array> {
  const maxBytes = options.maxBytes ?? 15 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 12_000;

  let currentUrl = rawUrl;
  let res: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafeOutboundUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      res = await fetch(safeUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "Firma-PDF-Fetcher/1.0",
          Accept: "application/pdf,*/*;q=0.8",
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === "AbortError") {
        throw new Error(`Timed out fetching pdf_url after ${timeoutMs}ms.`);
      }
      throw new Error(
        `Failed to fetch pdf_url: ${err instanceof Error ? err.message : "network error"}`
      );
    }
    clearTimeout(timer);

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        throw new Error(`Redirect response (${res.status}) missing Location header.`);
      }
      if (hop === MAX_REDIRECTS) {
        throw new Error("Too many redirects while fetching pdf_url.");
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    break;
  }

  if (!res || !res.ok) {
    throw new Error(`Failed to fetch pdf_url (${res?.status ?? "unknown"}): ${rawUrl}`);
  }

  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (!Number.isNaN(declared) && declared > maxBytes) {
      throw new Error(
        `PDF exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`
      );
    }
  }

  if (!res.body) {
    throw new Error("Empty response body from pdf_url.");
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(
        `PDF exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`
      );
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }

  if (
    merged.byteLength < 5 ||
    merged[0] !== 0x25 || // %
    merged[1] !== 0x50 || // P
    merged[2] !== 0x44 || // D
    merged[3] !== 0x46 || // F
    merged[4] !== 0x2d // -
  ) {
    throw new Error("Fetched pdf_url does not appear to be a valid PDF file.");
  }

  return merged;
}
