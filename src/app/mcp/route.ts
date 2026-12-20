import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { verifyMcpAuth } from "@/lib/auth";
import { getConfig } from "@/lib/config";
import { extractClientInfo, requestOrigin } from "@/lib/crypto";
import { createFirmaMcpServer } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-API-Key, Mcp-Session-Id, Accept",
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

async function handleMcpRequest(request: Request): Promise<Response> {
  const auth = verifyMcpAuth(request);
  if (!auth.ok) {
    return withCors(
      Response.json(
        {
          jsonrpc: "2.0",
          error: { code: -32001, message: auth.error || "Unauthorized" },
          id: null,
        },
        { status: auth.status ?? 401 }
      )
    );
  }

  const { ip, userAgent } = extractClientInfo(request);
  const origin = requestOrigin(request);

  const server = createFirmaMcpServer(
    { ip, userAgent, origin },
    auth.mode === "sandbox" ? { sandboxScope: auth.sandboxScope } : undefined
  );
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // Stateless mode for Vercel serverless
    enableJsonResponse: true,
  });

  await server.connect(transport);
  const response = await transport.handleRequest(request);
  return withCors(response);
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: Request) {
  return handleMcpRequest(request);
}

export async function GET(request: Request) {
  const accept = request.headers.get("accept") || "";
  if (accept.includes("text/event-stream")) {
    // Stateless Streamable HTTP MCP server: do not hold open idle SSE streams (prevents 300s Vercel timeouts)
    return withCors(
      Response.json(
        {
          jsonrpc: "2.0",
          error: { code: -32000, message: "Server does not offer an SSE stream on GET; use POST /mcp." },
          id: null,
        },
        { status: 405, headers: { Allow: "POST, OPTIONS" } }
      )
    );
  }
  const cfg = getConfig();
  return withCors(
    Response.json({
      name: "firma",
      version: "1.0.0",
      protocol: "MCP Streamable HTTP (stateless)",
      endpoint: "/mcp",
      auth: "Authorization: Bearer <FIRMA_API_KEY>",
      ...(cfg.demoMode && cfg.sandboxApiKey
        ? {
            sandbox: {
              enabled: true,
              api_key: cfg.sandboxApiKey,
              header: `Authorization: Bearer ${cfg.sandboxApiKey}`,
              ttl_minutes: 60,
              note: "Public ephemeral sandbox — documents auto-expire after 1 hour, emails are disabled, and nothing is permanently stored.",
            },
          }
        : {}),
    })
  );
}

export async function DELETE(request: Request) {
  return handleMcpRequest(request);
}
