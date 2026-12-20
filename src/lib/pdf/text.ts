import type { PDFFont } from "pdf-lib";

const CHAR_REPLACEMENTS: Record<string, string> = {
  "\r": "",
  "\u00a0": " ",
  "\u00ad": "",
  "\u200b": "",
  "\ufeff": "",
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2013": "-",
  "\u2014": "--",
  "\u2018": "'",
  "\u2019": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u2022": "*",
  "\u2026": "...",
  "\u2192": "->",
  "\u2190": "<-",
  "\u2264": "<=",
  "\u2265": ">=",
  "\u2713": "[x]",
  "\u2714": "[x]",
  "\u2717": "[ ]",
  "\u2610": "[ ]",
  "\u2611": "[x]",
};

/**
 * Sanitizes text so pdf-lib standard WinAnsi fonts never throw encoding errors.
 */
export function sanitizeWinAnsi(input: string): string {
  let out = "";
  for (const ch of input) {
    if (ch in CHAR_REPLACEMENTS) {
      out += CHAR_REPLACEMENTS[ch];
      continue;
    }
    const code = ch.codePointAt(0) ?? 32;
    if (ch === "\n" || ch === "\t") {
      out += ch === "\t" ? "    " : "\n";
    } else if (code >= 32 && code <= 126) {
      out += ch;
    } else if (code >= 160 && code <= 255) {
      // Latin-1 supplement is supported in WinAnsi
      out += ch;
    } else if (code === 0x20ac) {
      // Euro sign
      out += ch;
    } else {
      out += "?";
    }
  }
  return out;
}

export function wrapText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safe = sanitizeWinAnsi(text);
  const paragraphs = safe.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    const words = para.split(/\s+/);
    let current = "";

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        // Break overly long tokens (e.g. hashes or URLs)
        if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
          let chunk = "";
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines;
}

/**
 * Truncates text cleanly with "..." so it never overflows a PDF box width.
 */
export function truncateToWidth(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string {
  const safe = sanitizeWinAnsi(text).replace(/\n+/g, " ").trim();
  if (!safe) return "";
  if (font.widthOfTextAtSize(safe, fontSize) <= maxWidth) return safe;
  const ellipsis = "...";
  const ellipsisW = font.widthOfTextAtSize(ellipsis, fontSize);
  let out = "";
  for (const ch of safe) {
    if (font.widthOfTextAtSize(out + ch, fontSize) + ellipsisW > maxWidth) {
      break;
    }
    out += ch;
  }
  return out.trimEnd() + ellipsis;
}

export function stripHtmlToMarkdown(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, "\n# $1\n\n")
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, "\n## $1\n\n")
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "\n### $1\n\n")
    .replace(/<h[4-6][^>]*>([\s\S]*?)<\/h[4-6]>/gi, "\n#### $1\n\n")
    .replace(/<hr[^>]*\/?>/gi, "\n---\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "- $1\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<td[^>]*>([\s\S]*?)<\/td>/gi, "$1 | ")
    .replace(/<th[^>]*>([\s\S]*?)<\/th>/gi, "**$1** | ")
    .replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, "**$1**")
    .replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, "**$1**")
    .replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, "*$1*")
    .replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, "*$1*")
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, "\n> $1\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
