import { marked, type Token, type Tokens } from "marked";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { sanitizeWinAnsi, stripHtmlToMarkdown, wrapText } from "./text";

const PAGE_WIDTH = 612; // US Letter
const PAGE_HEIGHT = 792;
const MARGIN_X = 60;
const MARGIN_TOP = 64;
const MARGIN_BOTTOM = 60;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const COLOR_INK = rgb(0.09, 0.1, 0.12);
const COLOR_MUTED = rgb(0.42, 0.45, 0.5);
const COLOR_RULE = rgb(0.84, 0.86, 0.89);
const COLOR_ACCENT = rgb(0.08, 0.24, 0.42);
const COLOR_BG_TINT = rgb(0.96, 0.97, 0.98);

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .trim();
}

export async function typesetDocumentToPdf(params: {
  title: string;
  content: string;
  format: "markdown" | "html";
  senderName: string;
  documentId: string;
  preparedDateIso?: string;
}): Promise<{ pdfBytes: Uint8Array; pageCount: number }> {
  const markdown =
    params.format === "html" ? stripHtmlToMarkdown(params.content) : params.content;

  const preparedDate = params.preparedDateIso ? new Date(params.preparedDateIso) : new Date();
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizeWinAnsi(params.title));
  pdfDoc.setAuthor(sanitizeWinAnsi(params.senderName));
  pdfDoc.setCreator("Firma E-Signature");
  pdfDoc.setProducer("Firma PDF Engine");
  pdfDoc.setCreationDate(preparedDate);
  pdfDoc.setModificationDate(preparedDate);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  let page: PDFPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let cursorY = PAGE_HEIGHT - MARGIN_TOP;

  const ensureSpace = (neededHeight: number) => {
    if (cursorY - neededHeight < MARGIN_BOTTOM) {
      page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      cursorY = PAGE_HEIGHT - MARGIN_TOP;
    }
  };

  const drawLines = (
    lines: string[],
    font: PDFFont,
    size: number,
    lineHeight: number,
    options?: {
      x?: number;
      color?: ReturnType<typeof rgb>;
      leftBar?: boolean;
      tintBox?: boolean;
    }
  ) => {
    const x = options?.x ?? MARGIN_X;
    const color = options?.color ?? COLOR_INK;

    for (const line of lines) {
      ensureSpace(lineHeight);
      if (options?.tintBox) {
        page.drawRectangle({
          x: x - 8,
          y: cursorY - lineHeight + 3,
          width: CONTENT_WIDTH - (x - MARGIN_X) + 8,
          height: lineHeight,
          color: COLOR_BG_TINT,
        });
      }
      if (options?.leftBar) {
        page.drawRectangle({
          x: x - 10,
          y: cursorY - lineHeight + 3,
          width: 2.5,
          height: lineHeight,
          color: COLOR_ACCENT,
        });
      }
      if (line) {
        page.drawText(line, {
          x,
          y: cursorY - size,
          size,
          font,
          color,
        });
      }
      cursorY -= lineHeight;
    }
  };

  // Document header banner on page 1
  const dateDisplay = new Date(params.preparedDateIso || Date.now()).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

  page.drawText(sanitizeWinAnsi(params.senderName.toUpperCase()), {
    x: MARGIN_X,
    y: cursorY - 8,
    size: 8.5,
    font: fontBold,
    color: COLOR_ACCENT,
  });
  const metaRight = sanitizeWinAnsi(`Prepared ${dateDisplay}  |  Ref: ${params.documentId}`);
  const metaWidth = fontRegular.widthOfTextAtSize(metaRight, 8.5);
  page.drawText(metaRight, {
    x: PAGE_WIDTH - MARGIN_X - metaWidth,
    y: cursorY - 8,
    size: 8.5,
    font: fontRegular,
    color: COLOR_MUTED,
  });
  cursorY -= 22;

  const titleLines = wrapText(params.title, fontBold, 20, CONTENT_WIDTH);
  drawLines(titleLines, fontBold, 20, 26, { color: COLOR_INK });
  cursorY -= 6;
  page.drawLine({
    start: { x: MARGIN_X, y: cursorY },
    end: { x: PAGE_WIDTH - MARGIN_X, y: cursorY },
    thickness: 1.25,
    color: COLOR_ACCENT,
  });
  cursorY -= 20;

  // Tokenize and render Markdown
  const tokens = marked.lexer(markdown);

  const renderTokens = (tokenList: Token[], indent = 0) => {
    for (const token of tokenList) {
      switch (token.type) {
        case "heading": {
          const t = token as Tokens.Heading;
          const size = t.depth === 1 ? 16 : t.depth === 2 ? 13.5 : 11.5;
          const lh = size * 1.4;
          const text = stripInlineMarkdown(t.text);
          const lines = wrapText(text, fontBold, size, CONTENT_WIDTH - indent);
          cursorY -= t.depth === 1 ? 10 : 8;
          ensureSpace(lines.length * lh + 24);
          drawLines(lines, fontBold, size, lh, {
            x: MARGIN_X + indent,
            color: t.depth <= 2 ? COLOR_ACCENT : COLOR_INK,
          });
          cursorY -= 4;
          break;
        }
        case "paragraph": {
          const t = token as Tokens.Paragraph;
          const text = stripInlineMarkdown(t.text);
          const lines = wrapText(text, fontRegular, 10.5, CONTENT_WIDTH - indent);
          drawLines(lines, fontRegular, 10.5, 15.5, { x: MARGIN_X + indent });
          cursorY -= 8;
          break;
        }
        case "list": {
          const t = token as Tokens.List;
          t.items.forEach((item, idx) => {
            const bullet = t.ordered ? `${(t.start || 1) + idx}.` : "*";
            const itemText = stripInlineMarkdown(item.text);
            const itemX = MARGIN_X + indent + 18;
            const lines = wrapText(itemText, fontRegular, 10.5, CONTENT_WIDTH - indent - 18);
            ensureSpace(16);
            page.drawText(sanitizeWinAnsi(bullet), {
              x: MARGIN_X + indent + 4,
              y: cursorY - 10.5,
              size: 10.5,
              font: fontBold,
              color: COLOR_ACCENT,
            });
            drawLines(lines, fontRegular, 10.5, 15.5, { x: itemX });
            cursorY -= 3;
          });
          cursorY -= 6;
          break;
        }
        case "blockquote": {
          const t = token as Tokens.Blockquote;
          const text = stripInlineMarkdown(t.text);
          const lines = wrapText(text, fontItalic, 10.5, CONTENT_WIDTH - indent - 20);
          cursorY -= 4;
          drawLines(lines, fontItalic, 10.5, 15.5, {
            x: MARGIN_X + indent + 16,
            color: COLOR_MUTED,
            leftBar: true,
          });
          cursorY -= 8;
          break;
        }
        case "code": {
          const t = token as Tokens.Code;
          const rawLines = sanitizeWinAnsi(t.text).split(/\r?\n/);
          const wrapped: string[] = [];
          for (const rl of rawLines) {
            const w = wrapText(rl || " ", fontMono, 9, CONTENT_WIDTH - indent - 16);
            wrapped.push(...w);
          }
          cursorY -= 4;
          drawLines(wrapped, fontMono, 9, 13, {
            x: MARGIN_X + indent + 10,
            tintBox: true,
          });
          cursorY -= 8;
          break;
        }
        case "hr": {
          ensureSpace(18);
          cursorY -= 6;
          page.drawLine({
            start: { x: MARGIN_X + indent, y: cursorY },
            end: { x: PAGE_WIDTH - MARGIN_X, y: cursorY },
            thickness: 0.75,
            color: COLOR_RULE,
          });
          cursorY -= 12;
          break;
        }
        case "table": {
          const t = token as Tokens.Table;
          const colCount = Math.max(t.header.length, 1);
          const colWidth = (CONTENT_WIDTH - indent) / colCount;
          cursorY -= 4;

          // Header row
          ensureSpace(22);
          page.drawRectangle({
            x: MARGIN_X + indent,
            y: cursorY - 18,
            width: CONTENT_WIDTH - indent,
            height: 20,
            color: COLOR_BG_TINT,
          });
          t.header.forEach((cell, ci) => {
            const text = sanitizeWinAnsi(stripInlineMarkdown(cell.text)).slice(0, 40);
            page.drawText(text, {
              x: MARGIN_X + indent + ci * colWidth + 6,
              y: cursorY - 13,
              size: 9.5,
              font: fontBold,
              color: COLOR_INK,
            });
          });
          cursorY -= 22;

          for (const row of t.rows) {
            const cellLines = row.map((cell) =>
              wrapText(stripInlineMarkdown(cell.text), fontRegular, 9.5, colWidth - 10)
            );
            const maxLines = Math.max(...cellLines.map((cl) => cl.length), 1);
            const rowHeight = maxLines * 13 + 6;
            ensureSpace(rowHeight);
            cellLines.forEach((lines, ci) => {
              lines.forEach((line, li) => {
                page.drawText(line, {
                  x: MARGIN_X + indent + ci * colWidth + 6,
                  y: cursorY - 11 - li * 13,
                  size: 9.5,
                  font: fontRegular,
                  color: COLOR_INK,
                });
              });
            });
            cursorY -= rowHeight;
            page.drawLine({
              start: { x: MARGIN_X + indent, y: cursorY + 2 },
              end: { x: PAGE_WIDTH - MARGIN_X, y: cursorY + 2 },
              thickness: 0.5,
              color: COLOR_RULE,
            });
          }
          cursorY -= 10;
          break;
        }
        case "space":
          break;
        default: {
          if ("text" in token && typeof token.text === "string" && token.text.trim()) {
            const lines = wrapText(
              stripInlineMarkdown(token.text),
              fontRegular,
              10.5,
              CONTENT_WIDTH - indent
            );
            drawLines(lines, fontRegular, 10.5, 15.5, { x: MARGIN_X + indent });
            cursorY -= 6;
          }
          break;
        }
      }
    }
  };

  renderTokens(tokens);

  // Add running headers (page 2+) and footers on every page
  const pages = pdfDoc.getPages();
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    const pageNum = idx + 1;
    if (pageNum > 1) {
      p.drawText(sanitizeWinAnsi(params.title).slice(0, 70), {
        x: MARGIN_X,
        y: PAGE_HEIGHT - 36,
        size: 8,
        font: fontRegular,
        color: COLOR_MUTED,
      });
      p.drawLine({
        start: { x: MARGIN_X, y: PAGE_HEIGHT - 42 },
        end: { x: PAGE_WIDTH - MARGIN_X, y: PAGE_HEIGHT - 42 },
        thickness: 0.5,
        color: COLOR_RULE,
      });
    }

    p.drawLine({
      start: { x: MARGIN_X, y: 40 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: 40 },
      thickness: 0.5,
      color: COLOR_RULE,
    });
    p.drawText(sanitizeWinAnsi(`Document ID: ${params.documentId}  |  Firma E-Signature`), {
      x: MARGIN_X,
      y: 26,
      size: 8,
      font: fontRegular,
      color: COLOR_MUTED,
    });
    const pgLabel = `Page ${pageNum} of ${totalPages}`;
    const pgW = fontRegular.widthOfTextAtSize(pgLabel, 8);
    p.drawText(pgLabel, {
      x: PAGE_WIDTH - MARGIN_X - pgW,
      y: 26,
      size: 8,
      font: fontRegular,
      color: COLOR_MUTED,
    });
  });

  const pdfBytes = await pdfDoc.save();
  return { pdfBytes, pageCount: totalPages };
}
