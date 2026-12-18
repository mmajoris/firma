import { verifyDocumentPublic } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id") || undefined;
  const sha256 = url.searchParams.get("sha256") || undefined;

  if (!id && !sha256) {
    return Response.json(
      { error: "Provide query parameter ?id=doc_... or ?sha256=<64-hex-hash>" },
      { status: 400 }
    );
  }

  const result = await verifyDocumentPublic({ documentId: id, sha256 });
  return Response.json(result, { status: result.document ? 200 : 404 });
}
