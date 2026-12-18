import { getConfig } from "@/lib/config";
import { getDemoOriginalPdf } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!getConfig().demoMode) {
    return Response.json({ error: "Demo mode is disabled." }, { status: 404 });
  }

  const { pdfBytes, sha256, pageCount } = await getDemoOriginalPdf();

  return new Response(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="firma-demo-mutual-nda.pdf"',
      "Cache-Control": "public, max-age=300",
      "X-Original-Pdf-Sha256": sha256,
      "X-Page-Count": String(pageCount),
    },
  });
}
