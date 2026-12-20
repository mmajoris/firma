import { PDFDocument, StandardFonts, rgb, type PDFImage, type PDFPage } from "pdf-lib";
import { verifyUrlForDocument } from "../config";
import { computeAuditEventHash } from "../crypto";
import type {
  AuditEventRecord,
  DocumentRecord,
  FieldRecord,
  SignerRecord,
} from "../types";
import { sanitizeWinAnsi, truncateToWidth, wrapText } from "./text";

const LETTER_W = 612;
const LETTER_H = 792;
const MARGIN = 48;
const INNER_W = LETTER_W - MARGIN * 2;

const C_INK = rgb(0.08, 0.1, 0.13);
const C_MUTED = rgb(0.42, 0.46, 0.52);
const C_BORDER = rgb(0.84, 0.86, 0.9);
const C_ACCENT = rgb(0.07, 0.24, 0.42);
const C_GREEN = rgb(0.07, 0.46, 0.27);
const C_GREEN_BG = rgb(0.92, 0.98, 0.94);
const C_PANEL_BG = rgb(0.97, 0.975, 0.985);

export async function inspectPdf(pdfBytes: Uint8Array | Buffer): Promise<{
  pageCount: number;
  pages: Array<{ page: number; width: number; height: number }>;
}> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false });
  const pages = doc.getPages();
  return {
    pageCount: pages.length,
    pages: pages.map((p, idx) => {
      const { width, height } = p.getSize();
      return { page: idx + 1, width, height };
    }),
  };
}

export function verifyAuditChain(events: AuditEventRecord[]): {
  valid: boolean;
  count: number;
  brokenAtEventId?: string;
} {
  let prevHash: string | null = null;
  for (const evt of events) {
    if (evt.prev_hash !== prevHash) {
      return { valid: false, count: events.length, brokenAtEventId: evt.id };
    }
    const recomputed = computeAuditEventHash({
      id: evt.id,
      document_id: evt.document_id,
      signer_id: evt.signer_id,
      event_type: evt.event_type,
      actor_name: evt.actor_name,
      actor_email: evt.actor_email,
      ip_address: evt.ip_address,
      user_agent: evt.user_agent,
      details: evt.details,
      prev_hash: evt.prev_hash,
      created_at: evt.created_at,
    });
    if (recomputed !== evt.event_hash) {
      return { valid: false, count: events.length, brokenAtEventId: evt.id };
    }
    prevHash = evt.event_hash;
  }
  return { valid: true, count: events.length };
}

function fmtUtc(iso: string | null): string {
  if (!iso) return "N/A";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

function drawImageContain(
  page: PDFPage,
  image: PDFImage,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  const scale = Math.min(boxW / image.width, boxH / image.height);
  const drawW = image.width * scale;
  const drawH = image.height * scale;
  const x = boxX + (boxW - drawW) / 2;
  const y = boxY + (boxH - drawH) / 2;
  page.drawImage(image, { x, y, width: drawW, height: drawH });
}

export async function finalizeSignedPdf(params: {
  originalPdfBytes: Buffer | Uint8Array;
  document: DocumentRecord;
  signers: SignerRecord[];
  fields: FieldRecord[];
  auditEvents: AuditEventRecord[];
  signatureImagesBySignerId: Record<string, Buffer>;
  fieldImagesByFieldId?: Record<string, Buffer>;
  requestOrigin?: string;
}): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(params.originalPdfBytes);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  // Embed all signer signature PNGs once
  const embeddedSigs: Record<string, PDFImage> = {};
  for (const [signerId, buf] of Object.entries(params.signatureImagesBySignerId)) {
    try {
      embeddedSigs[signerId] = await pdfDoc.embedPng(buf);
    } catch {
      // Fallback gracefully if PNG invalid
    }
  }

  // 1. If placed_fields mode, burn all filled fields permanently onto existing pages
  if (params.document.signing_mode === "placed_fields" && params.fields.length > 0) {
    const pages = pdfDoc.getPages();
    for (const field of params.fields) {
      const page = pages[field.page - 1];
      if (!page) continue;
      const { width: pageW, height: pageH } = page.getSize();
      const boxW = field.width * pageW;
      const boxH = field.height * pageH;
      const boxX = field.x * pageW;
      // Convert top-left normalized Y to PDF bottom-left Y
      const boxY = pageH - (field.y + field.height) * pageH;

      if (field.type === "signature" || field.type === "initials") {
        const customBuf = params.fieldImagesByFieldId?.[field.id];
        let img: PDFImage | undefined;
        if (customBuf) {
          try {
            img = await pdfDoc.embedPng(customBuf);
          } catch {
            img = undefined;
          }
        }
        if (!img && field.type === "signature") {
          img = embeddedSigs[field.signer_id];
        }
        if (img) {
          drawImageContain(page, img, boxX + 2, boxY + 2, boxW - 4, boxH - 4);
        } else if (field.value) {
          const text = sanitizeWinAnsi(field.value);
          const fontSize = Math.min(18, Math.max(9, boxH * 0.55));
          page.drawText(text, {
            x: boxX + 4,
            y: boxY + (boxH - fontSize) / 2,
            size: fontSize,
            font: fontItalic,
            color: C_ACCENT,
          });
        }
      } else if (field.type === "checkbox") {
        const checked = field.value === "true" || field.value === "checked" || field.value === "1";
        const size = Math.min(boxW, boxH, 16);
        page.drawRectangle({
          x: boxX + 1,
          y: boxY + (boxH - size) / 2,
          width: size,
          height: size,
          borderColor: C_INK,
          borderWidth: 1,
        });
        if (checked) {
          page.drawText("X", {
            x: boxX + size * 0.28,
            y: boxY + (boxH - size) / 2 + size * 0.18,
            size: size * 0.78,
            font: fontBold,
            color: C_ACCENT,
          });
        }
      } else if (field.value) {
        const text = sanitizeWinAnsi(field.value);
        const fontSize = Math.min(11, Math.max(8, boxH * 0.55));
        const lines = wrapText(text, fontRegular, fontSize, Math.max(boxW - 6, 20));
        lines.slice(0, 3).forEach((line, idx) => {
          page.drawText(line, {
            x: boxX + 3,
            y: boxY + boxH - fontSize - 3 - idx * (fontSize + 2),
            size: fontSize,
            font: fontRegular,
            color: C_INK,
          });
        });
      }
    }
  }

  // 2. If signature_block mode, append a formal Execution & Signature Page
  if (params.document.signing_mode === "signature_block") {
    let execPage = pdfDoc.addPage([LETTER_W, LETTER_H]);
    let y = LETTER_H - MARGIN;

    execPage.drawText("EXECUTION & SIGNATURE PAGE", {
      x: MARGIN,
      y: y - 10,
      size: 9,
      font: fontBold,
      color: C_ACCENT,
    });
    y -= 26;

    const titleLines = wrapText(params.document.title, fontBold, 17, INNER_W);
    for (const line of titleLines) {
      execPage.drawText(line, { x: MARGIN, y: y - 15, size: 17, font: fontBold, color: C_INK });
      y -= 22;
    }

    y -= 4;
    execPage.drawLine({
      start: { x: MARGIN, y },
      end: { x: LETTER_W - MARGIN, y },
      thickness: 1,
      color: C_ACCENT,
    });
    y -= 18;

    const witnessText =
      "IN WITNESS WHEREOF, each of the undersigned parties has reviewed and electronically executed this document with full intent to be legally bound pursuant to the U.S. ESIGN Act (15 U.S.C. § 7001 et seq.) and the Uniform Electronic Transactions Act (UETA).";
    const witnessLines = wrapText(witnessText, fontRegular, 10, INNER_W);
    for (const line of witnessLines) {
      execPage.drawText(line, { x: MARGIN, y: y - 10, size: 10, font: fontRegular, color: C_MUTED });
      y -= 14.5;
    }
    y -= 18;

    for (const signer of params.signers) {
      const cardH = 132;
      if (y - cardH < MARGIN + 30) {
        execPage.drawText(
          sanitizeWinAnsi(`Document ID: ${params.document.id}  |  Original SHA-256: ${params.document.original_pdf_sha256.slice(0, 24)}...`),
          { x: MARGIN, y: 26, size: 7.5, font: fontMono, color: C_MUTED }
        );
        execPage = pdfDoc.addPage([LETTER_W, LETTER_H]);
        y = LETTER_H - MARGIN;
      }

      // Signature card container
      execPage.drawRectangle({
        x: MARGIN,
        y: y - cardH,
        width: INNER_W,
        height: cardH,
        color: C_PANEL_BG,
        borderColor: C_BORDER,
        borderWidth: 0.9,
      });

      const statusBadge = signer.status === "signed" ? "ELECTRONICALLY SIGNED" : signer.status.toUpperCase();
      const badgeW = fontBold.widthOfTextAtSize(statusBadge, 8) + 12;

      // Top role/signer strip (truncated cleanly so it never collides with badge)
      const roleLabel = signer.role ? `${signer.role.toUpperCase()}  |  ` : "";
      const maxHeaderW = INNER_W - badgeW - 36;
      execPage.drawText(
        truncateToWidth(`${roleLabel}${signer.signed_name || signer.name}`, fontBold, 10.5, maxHeaderW),
        {
          x: MARGIN + 14,
          y: y - 20,
          size: 10.5,
          font: fontBold,
          color: C_INK,
        }
      );

      execPage.drawRectangle({
        x: MARGIN + INNER_W - badgeW - 12,
        y: y - 24,
        width: badgeW,
        height: 15,
        color: C_GREEN_BG,
      });
      execPage.drawText(statusBadge, {
        x: MARGIN + INNER_W - badgeW - 6,
        y: y - 19.5,
        size: 8,
        font: fontBold,
        color: C_GREEN,
      });

      // Signature image box (left side)
      const sigBoxX = MARGIN + 14;
      const sigBoxY = y - cardH + 22;
      const sigBoxW = 240;
      const sigBoxH = 74;
      execPage.drawRectangle({
        x: sigBoxX,
        y: sigBoxY,
        width: sigBoxW,
        height: sigBoxH,
        color: rgb(1, 1, 1),
        borderColor: C_BORDER,
        borderWidth: 0.6,
      });

      const sigImg = embeddedSigs[signer.id];
      if (sigImg) {
        drawImageContain(execPage, sigImg, sigBoxX + 6, sigBoxY + 6, sigBoxW - 12, sigBoxH - 12);
      } else if (signer.signature_typed_text || signer.signed_name) {
        execPage.drawText(sanitizeWinAnsi(signer.signature_typed_text || signer.signed_name || ""), {
          x: sigBoxX + 12,
          y: sigBoxY + 28,
          size: 18,
          font: fontItalic,
          color: C_ACCENT,
        });
      }

      execPage.drawText("Electronic Signature", {
        x: sigBoxX,
        y: y - cardH + 10,
        size: 7.5,
        font: fontRegular,
        color: C_MUTED,
      });

      // Metadata column (right side)
      const colX = sigBoxX + sigBoxW + 20;
      let metaY = y - 42;
      const rows: Array<[string, string]> = [
        ["Printed Name:", signer.signed_name || signer.name],
        ...(signer.signed_title ? ([["Title / Company:", signer.signed_title]] as Array<[string, string]>) : []),
        ["Email:", signer.email],
        ["Signed At:", fmtUtc(signer.signed_at)],
        ["IP Address:", signer.signed_ip || "N/A"],
      ];
      const maxMetaValW = MARGIN + INNER_W - (colX + 82) - 10;
      for (const [k, v] of rows) {
        execPage.drawText(k, { x: colX, y: metaY, size: 8.5, font: fontBold, color: C_MUTED });
        execPage.drawText(truncateToWidth(v, fontRegular, 8.5, maxMetaValW), {
          x: colX + 82,
          y: metaY,
          size: 8.5,
          font: fontRegular,
          color: C_INK,
        });
        metaY -= 14;
      }

      y -= cardH + 14;
    }

    execPage.drawText(
      sanitizeWinAnsi(`Document ID: ${params.document.id}  |  Original SHA-256: ${params.document.original_pdf_sha256.slice(0, 24)}...`),
      { x: MARGIN, y: 26, size: 7.5, font: fontMono, color: C_MUTED }
    );
  }

  // 3. Always append Certificate of Completion & Tamper-Evident Audit Trail
  const chainCheck = verifyAuditChain(params.auditEvents);
  let certPage = pdfDoc.addPage([LETTER_W, LETTER_H]);
  let cy = LETTER_H - MARGIN;

  const ensureCertSpace = (needed: number) => {
    if (cy - needed < MARGIN + 24) {
      certPage = pdfDoc.addPage([LETTER_W, LETTER_H]);
      cy = LETTER_H - MARGIN;
      certPage.drawText(
        sanitizeWinAnsi(`CERTIFICATE OF COMPLETION (CONTINUED)  |  ${params.document.id}`),
        { x: MARGIN, y: cy - 10, size: 8.5, font: fontBold, color: C_MUTED }
      );
      cy -= 26;
    }
  };

  // Top Header Bar
  certPage.drawRectangle({
    x: MARGIN,
    y: cy - 52,
    width: INNER_W,
    height: 52,
    color: C_ACCENT,
  });
  certPage.drawText("CERTIFICATE OF COMPLETION", {
    x: MARGIN + 16,
    y: cy - 24,
    size: 15,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  certPage.drawText(
    "Tamper-Evident Electronic Signature Record  |  ESIGN Act (15 U.S.C. § 7001) & UETA Compliant",
    {
      x: MARGIN + 16,
      y: cy - 41,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.84, 0.9, 0.96),
    }
  );
  cy -= 68;

  // Document Summary Box
  certPage.drawRectangle({
    x: MARGIN,
    y: cy - 112,
    width: INNER_W,
    height: 112,
    color: C_PANEL_BG,
    borderColor: C_BORDER,
    borderWidth: 0.8,
  });

  const summaryRows: Array<[string, string]> = [
    ["Document Title", params.document.title],
    ["Document ID", params.document.id],
    ["Status", `COMPLETED  (${params.signers.length} signer${params.signers.length === 1 ? "" : "s"})`],
    ["Sender", params.document.sender_email ? `${params.document.sender_name} <${params.document.sender_email}>` : params.document.sender_name],
    ["Created / Completed", `${fmtUtc(params.document.created_at)}  ->  ${fmtUtc(params.document.completed_at || new Date().toISOString())}`],
    ["Original PDF SHA-256", params.document.original_pdf_sha256],
    [
      "Audit Chain Integrity",
      chainCheck.valid
        ? `VERIFIED (${chainCheck.count} cryptographically chained events)`
        : "CHECK FAILED",
    ],
  ];

  let sy = cy - 16;
  const maxSummaryValW = INNER_W - 144;
  for (const [label, val] of summaryRows) {
    certPage.drawText(label + ":", {
      x: MARGIN + 12,
      y: sy,
      size: 8.5,
      font: fontBold,
      color: C_MUTED,
    });
    const isMono = label.includes("SHA-256") || label === "Document ID";
    const valFont = isMono ? fontMono : label === "Status" ? fontBold : fontRegular;
    const valSize = isMono ? 7.8 : 8.5;
    certPage.drawText(truncateToWidth(val, valFont, valSize, maxSummaryValW), {
      x: MARGIN + 132,
      y: sy,
      size: valSize,
      font: valFont,
      color: label === "Status" || label === "Audit Chain Integrity" ? C_GREEN : C_INK,
    });
    sy -= 14.5;
  }
  cy -= 128;

  // Signer Details Section
  certPage.drawText("SIGNER VERIFICATION RECORDS", {
    x: MARGIN,
    y: cy - 10,
    size: 9.5,
    font: fontBold,
    color: C_ACCENT,
  });
  cy -= 20;

  for (const signer of params.signers) {
    const rowH = 74;
    ensureCertSpace(rowH + 10);
    certPage.drawRectangle({
      x: MARGIN,
      y: cy - rowH,
      width: INNER_W,
      height: rowH,
      borderColor: C_BORDER,
      borderWidth: 0.75,
    });

    const maxSignerTextW = INNER_W - 140;
    certPage.drawText(
      truncateToWidth(
        `${signer.signed_name || signer.name} <${signer.email}>${signer.role ? ` (${signer.role})` : ""}`,
        fontBold,
        9.5,
        maxSignerTextW
      ),
      { x: MARGIN + 10, y: cy - 15, size: 9.5, font: fontBold, color: C_INK }
    );

    const detailLines = [
      `Signed: ${fmtUtc(signer.signed_at)}   |   Viewed: ${fmtUtc(signer.viewed_at)}`,
      `ESIGN Consent: ${signer.esign_consent_version || "ESIGN-UETA-2026-v1"} accepted at ${fmtUtc(signer.esign_consent_accepted_at)}`,
      `IP Address: ${signer.signed_ip || "N/A"}   |   Method: ${signer.signature_type || "electronic"}`,
      `User-Agent: ${signer.signed_user_agent || "N/A"}`,
    ];
    detailLines.forEach((dl, i) => {
      certPage.drawText(truncateToWidth(dl, fontRegular, 7.5, maxSignerTextW), {
        x: MARGIN + 10,
        y: cy - 29 - i * 11.5,
        size: 7.5,
        font: fontRegular,
        color: C_MUTED,
      });
    });

    // Small signature thumbnail on right side
    const sigImg = embeddedSigs[signer.id];
    if (sigImg) {
      drawImageContain(certPage, sigImg, MARGIN + INNER_W - 120, cy - rowH + 12, 108, 48);
    }

    cy -= rowH + 8;
  }

  cy -= 8;
  ensureCertSpace(50);
  certPage.drawText("CHRONOLOGICAL AUDIT TRAIL (HASH-CHAINED)", {
    x: MARGIN,
    y: cy - 10,
    size: 9.5,
    font: fontBold,
    color: C_ACCENT,
  });
  cy -= 22;

  // Table header
  certPage.drawRectangle({
    x: MARGIN,
    y: cy - 16,
    width: INNER_W,
    height: 16,
    color: C_PANEL_BG,
  });
  certPage.drawText("TIMESTAMP (UTC)", { x: MARGIN + 6, y: cy - 11.5, size: 7.5, font: fontBold, color: C_MUTED });
  certPage.drawText("EVENT", { x: MARGIN + 126, y: cy - 11.5, size: 7.5, font: fontBold, color: C_MUTED });
  certPage.drawText("ACTOR", { x: MARGIN + 236, y: cy - 11.5, size: 7.5, font: fontBold, color: C_MUTED });
  certPage.drawText("IP ADDRESS", { x: MARGIN + 368, y: cy - 11.5, size: 7.5, font: fontBold, color: C_MUTED });
  certPage.drawText("CHAIN HASH", { x: MARGIN + 448, y: cy - 11.5, size: 7.5, font: fontBold, color: C_MUTED });
  cy -= 20;

  for (const evt of params.auditEvents) {
    ensureCertSpace(16);
    certPage.drawText(sanitizeWinAnsi(fmtUtc(evt.created_at)), {
      x: MARGIN + 6,
      y: cy - 9,
      size: 7,
      font: fontMono,
      color: C_INK,
    });
    certPage.drawText(sanitizeWinAnsi(evt.event_type), {
      x: MARGIN + 126,
      y: cy - 9,
      size: 7.3,
      font: fontBold,
      color: C_INK,
    });
    const actor = evt.actor_email || evt.actor_name || "system";
    certPage.drawText(sanitizeWinAnsi(actor).slice(0, 26), {
      x: MARGIN + 236,
      y: cy - 9,
      size: 7.3,
      font: fontRegular,
      color: C_MUTED,
    });
    certPage.drawText(sanitizeWinAnsi(evt.ip_address || "-").slice(0, 18), {
      x: MARGIN + 368,
      y: cy - 9,
      size: 7,
      font: fontMono,
      color: C_MUTED,
    });
    certPage.drawText(sanitizeWinAnsi(evt.event_hash.slice(0, 12)), {
      x: MARGIN + 448,
      y: cy - 9,
      size: 7,
      font: fontMono,
      color: C_ACCENT,
    });
    cy -= 14;
    certPage.drawLine({
      start: { x: MARGIN, y: cy + 2 },
      end: { x: LETTER_W - MARGIN, y: cy + 2 },
      thickness: 0.4,
      color: C_BORDER,
    });
  }

  // Verification footer on last certificate page
  const verifyUrl = verifyUrlForDocument(params.document.id, params.requestOrigin);
  ensureCertSpace(44);
  cy -= 12;
  certPage.drawRectangle({
    x: MARGIN,
    y: cy - 34,
    width: INNER_W,
    height: 34,
    color: C_GREEN_BG,
    borderColor: C_GREEN,
    borderWidth: 0.6,
  });
  certPage.drawText("INDEPENDENT TAMPER-EVIDENCE VERIFICATION", {
    x: MARGIN + 10,
    y: cy - 13,
    size: 8,
    font: fontBold,
    color: C_GREEN,
  });
  certPage.drawText(
    truncateToWidth(
      `Verify this PDF's SHA-256 fingerprint anytime at: ${verifyUrl}`,
      fontMono,
      7.6,
      INNER_W - 20
    ),
    { x: MARGIN + 10, y: cy - 26, size: 7.6, font: fontMono, color: C_INK }
  );

  // Set final PDF metadata
  pdfDoc.setTitle(sanitizeWinAnsi(`${params.document.title} (Signed)`));
  pdfDoc.setAuthor(sanitizeWinAnsi(params.document.sender_name));
  pdfDoc.setSubject(
    sanitizeWinAnsi(
      `Executed E-Signature Document | ID: ${params.document.id} | Original SHA-256: ${params.document.original_pdf_sha256}`
    )
  );
  pdfDoc.setCreator("Firma E-Signature");
  pdfDoc.setProducer("Firma Tamper-Evident PDF Engine");
  pdfDoc.setModificationDate(new Date());

  return pdfDoc.save();
}
