import { sha256Hex } from "./crypto";
import { typesetDocumentToPdf } from "./pdf/typesetter";

export const DEMO_DOCUMENT_TITLE = "Mutual Non-Disclosure Agreement";
export const DEMO_SENDER_NAME = "Acme Labs Inc.";
export const DEMO_SENDER_EMAIL = "legal@example.com";

export const DEMO_NDA_MARKDOWN = `# Mutual Non-Disclosure Agreement

**Effective Date:** Today (Interactive Sandbox Specimen — Non-Binding Demo)

This Mutual Non-Disclosure Agreement ("Agreement") is entered into between **Acme Labs Inc.** ("Disclosing Party") and the undersigned recipient ("Receiving Party") solely to demonstrate Firma's agent-first electronic signature, PDF flattening, and cryptographic audit certificate pipeline.

## 1. Purpose

The parties wish to explore a potential business or technical collaboration ("Purpose") and may exchange non-public technical, product, or commercial information.

## 2. Confidential Information

"Confidential Information" means any non-public information disclosed by either party in written, electronic, or oral form that is designated as confidential or reasonably understood to be confidential, including:

- Software architecture, source code, and API specifications
- Product roadmaps, pricing models, and operational metrics
- Security designs and integration plans

## 3. Obligations & Standard Exceptions

Each party agrees to protect the other's Confidential Information using at least the same degree of care it uses for its own confidential materials (and no less than reasonable care), and to use such information solely for the Purpose. Confidentiality obligations do not apply to information that is publicly available without breach, independently developed, or rightfully received from a third party.

## 4. Electronic Execution & Verification

Both parties acknowledge that this demonstration agreement is executed electronically pursuant to the U.S. ESIGN Act (15 U.S.C. § 7001) and UETA. Upon signing, Firma permanently flattens the signer's signature into the Execution Page and appends a hash-chained **Certificate of Completion** verifiable locally in any browser via SHA-256.
`;

export const DEMO_RECEIPT_STORAGE_KEY = "firma_demo_receipts_v1";

let cachedDemoPdf: {
  pdfBytes: Uint8Array;
  pageCount: number;
  sha256: string;
} | null = null;

export async function getDemoOriginalPdf(): Promise<{
  pdfBytes: Uint8Array;
  pageCount: number;
  sha256: string;
}> {
  if (cachedDemoPdf) {
    return cachedDemoPdf;
  }

  const { pdfBytes, pageCount } = await typesetDocumentToPdf({
    title: DEMO_DOCUMENT_TITLE,
    content: DEMO_NDA_MARKDOWN,
    format: "markdown",
    senderName: DEMO_SENDER_NAME,
    documentId: "doc_demo_preview",
    preparedDateIso: "2026-01-01T00:00:00.000Z",
  });

  const sha256 = sha256Hex(pdfBytes);
  cachedDemoPdf = { pdfBytes, pageCount, sha256 };
  return cachedDemoPdf;
}
