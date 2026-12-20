import { getConfig } from "./config";
import { hmacSha256Hex } from "./crypto";
import { assertSafeOutboundUrl } from "./net";

export async function dispatchWebhook(params: {
  url: string | null | undefined;
  event: string;
  payload: Record<string, unknown>;
}): Promise<void> {
  const cfg = getConfig();
  const targetUrl = params.url || cfg.webhookUrl;
  if (!targetUrl) return;

  let safeUrl: URL;
  try {
    safeUrl = await assertSafeOutboundUrl(targetUrl);
  } catch (err) {
    console.warn(
      `[firma] Blocked unsafe webhook URL (${params.event} -> ${targetUrl}):`,
      err instanceof Error ? err.message : err
    );
    return;
  }

  const timestamp = new Date().toISOString();
  const body = JSON.stringify({
    event: params.event,
    timestamp,
    data: params.payload,
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "Firma-Webhook/1.0",
    "X-Firma-Event": params.event,
    "X-Firma-Timestamp": timestamp,
  };

  if (cfg.webhookSecret) {
    headers["X-Firma-Signature"] = `sha256=${hmacSha256Hex(cfg.webhookSecret, body)}`;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    await fetch(safeUrl.toString(), {
      method: "POST",
      redirect: "error",
      headers,
      body,
      signal: controller.signal,
    });
    clearTimeout(timer);
  } catch (err) {
    console.error(`[firma] Webhook delivery failed (${params.event} -> ${targetUrl}):`, err);
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function sendResendEmail(payload: {
  to: string[];
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{ filename: string; content: string }>;
}): Promise<{ sent: boolean; id?: string; error?: string }> {
  const cfg = getConfig();
  if (!cfg.resendApiKey) {
    return { sent: false, error: "RESEND_API_KEY not configured" };
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: cfg.fromEmail,
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
        attachments: payload.attachments,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error("[firma] Resend API error:", res.status, errText);
      return { sent: false, error: `Resend error ${res.status}: ${errText}` };
    }
    const data = (await res.json()) as { id?: string };
    return { sent: true, id: data.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[firma] Resend email error:", msg);
    return { sent: false, error: msg };
  }
}

export async function sendSigningInviteEmail(params: {
  toEmail: string;
  signerName: string;
  senderName: string;
  documentTitle: string;
  description?: string | null;
  signingUrl: string;
  expiresAt?: string | null;
}): Promise<{ sent: boolean; id?: string; error?: string }> {
  const safeTitle = escapeHtml(params.documentTitle);
  const safeSender = escapeHtml(params.senderName);
  const safeSigner = escapeHtml(params.signerName);
  const safeDesc = params.description ? escapeHtml(params.description) : "";
  const safeSigningUrl = escapeHtml(params.signingUrl);

  const html = `
<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f5f6f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
    <div style="max-width:560px;margin:32px auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
      <div style="background:#0f172a;padding:20px 28px;color:#ffffff;">
        <div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.75;">Firma Electronic Signature</div>
        <div style="font-size:20px;font-weight:600;margin-top:4px;">Signature Requested</div>
      </div>
      <div style="padding:28px;">
        <p style="margin:0 0 14px;font-size:15px;line-height:1.5;">Hi ${safeSigner},</p>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">
          <strong>${safeSender}</strong> has sent you <strong>${safeTitle}</strong> for your electronic signature.
        </p>
        ${safeDesc ? `<div style="background:#f8fafc;border-left:3px solid #1e3a5f;padding:12px 14px;margin:0 0 20px;font-size:14px;color:#334155;">${safeDesc}</div>` : ""}
        <div style="margin:26px 0;">
          <a href="${safeSigningUrl}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:13px 26px;border-radius:8px;">
            Review &amp; Sign Document
          </a>
        </div>
        <p style="margin:0 0 8px;font-size:12px;color:#64748b;">
          Or copy and paste this secure link into your browser:<br />
          <a href="${safeSigningUrl}" style="color:#1e3a5f;word-break:break-all;">${safeSigningUrl}</a>
        </p>
        ${params.expiresAt ? `<p style="margin:12px 0 0;font-size:12px;color:#64748b;">This link expires on ${new Date(params.expiresAt).toUTCString()}.</p>` : ""}
      </div>
      <div style="border-top:1px solid #e5e7eb;padding:16px 28px;font-size:11px;color:#64748b;background:#fafafa;">
        Sent via Firma${(() => { try { const h = new URL(params.signingUrl).host; return h && !h.startsWith("localhost") ? ` (${escapeHtml(h)})` : ""; } catch { return ""; } })()}. Electronic signatures executed through Firma include a tamper-evident SHA-256 audit certificate compliant with the U.S. ESIGN Act and UETA.
      </div>
    </div>
  </body>
</html>`.trim();

  const text = `Hi ${params.signerName},\n\n${params.senderName} has sent you "${params.documentTitle}" for electronic signature.\n${params.description ? `\nNote: ${params.description}\n` : ""}\nReview & sign here:\n${params.signingUrl}\n`;

  return sendResendEmail({
    to: [params.toEmail],
    subject: `Signature requested: ${params.documentTitle}`,
    html,
    text,
  });
}

export async function sendCompletedDocumentEmail(params: {
  recipients: string[];
  documentId: string;
  documentTitle: string;
  signedPdfSha256: string;
  verifyUrl: string;
  signedPdfBytes: Uint8Array | Buffer;
}): Promise<{ sent: boolean; id?: string; error?: string }> {
  const uniqueRecipients = Array.from(new Set(params.recipients.filter(Boolean)));
  if (uniqueRecipients.length === 0) return { sent: false, error: "No recipients" };

  const slug =
    params.documentTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || params.documentId;

  const safeTitle = escapeHtml(params.documentTitle);
  const safeVerifyUrl = escapeHtml(params.verifyUrl);
  const html = `
<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f5f6f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
    <div style="max-width:560px;margin:32px auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
      <div style="background:#065f46;padding:20px 28px;color:#ffffff;">
        <div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.85;">Document Executed</div>
        <div style="font-size:20px;font-weight:600;margin-top:4px;">${safeTitle}</div>
      </div>
      <div style="padding:28px;">
        <p style="margin:0 0 14px;font-size:15px;line-height:1.5;">
          All parties have electronically signed <strong>${safeTitle}</strong>. Your finalized PDF — including the appended Certificate of Completion &amp; Audit Trail — is attached to this email.
        </p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px;margin:18px 0;font-size:12px;">
          <div style="color:#64748b;margin-bottom:4px;">Document ID</div>
          <div style="font-family:monospace;font-size:12px;margin-bottom:10px;">${escapeHtml(params.documentId)}</div>
          <div style="color:#64748b;margin-bottom:4px;">Signed PDF SHA-256 Fingerprint</div>
          <div style="font-family:monospace;font-size:11px;word-break:break-all;">${escapeHtml(params.signedPdfSha256)}</div>
        </div>
        <p style="margin:16px 0 0;font-size:13px;color:#334155;">
          Verify authenticity anytime at <a href="${safeVerifyUrl}" style="color:#065f46;">${safeVerifyUrl}</a>.
        </p>
      </div>
    </div>
  </body>
</html>`.trim();

  const text = `All parties have signed "${params.documentTitle}".\n\nDocument ID: ${params.documentId}\nSigned PDF SHA-256: ${params.signedPdfSha256}\nVerify: ${params.verifyUrl}\n\nThe finalized signed PDF with Certificate of Completion is attached.`;

  return sendResendEmail({
    to: uniqueRecipients,
    subject: `Completed: ${params.documentTitle} (Signed PDF attached)`,
    html,
    text,
    attachments: [
      {
        filename: `${slug}-signed.pdf`,
        content: Buffer.from(params.signedPdfBytes).toString("base64"),
      },
    ],
  });
}

export async function sendDeclinedDocumentEmail(params: {
  toEmail: string;
  documentId: string;
  documentTitle: string;
  signerName: string;
  signerEmail: string;
  reason: string;
}): Promise<{ sent: boolean; id?: string; error?: string }> {
  const safeTitle = escapeHtml(params.documentTitle);
  const safeSigner = escapeHtml(params.signerName);
  const safeEmail = escapeHtml(params.signerEmail);
  const safeReason = escapeHtml(params.reason);

  const html = `
<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f5f6f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
    <div style="max-width:560px;margin:32px auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
      <div style="background:#991b1b;padding:20px 28px;color:#ffffff;">
        <div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.85;">Document Declined</div>
        <div style="font-size:20px;font-weight:600;margin-top:4px;">${safeTitle}</div>
      </div>
      <div style="padding:28px;">
        <p style="margin:0 0 14px;font-size:15px;line-height:1.5;">
          <strong>${safeSigner}</strong> (${safeEmail}) declined to sign <strong>${safeTitle}</strong>.
        </p>
        <div style="background:#fef2f2;border-left:3px solid #dc2626;padding:12px 14px;margin:0 0 18px;font-size:14px;color:#7f1d1d;">
          <strong>Reason:</strong> ${safeReason}
        </div>
        <p style="margin:0;font-size:12px;color:#64748b;font-family:monospace;">Document ID: ${escapeHtml(params.documentId)}</p>
      </div>
    </div>
  </body>
</html>`.trim();

  const text = `${params.signerName} (${params.signerEmail}) declined to sign "${params.documentTitle}".\n\nReason: ${params.reason}\nDocument ID: ${params.documentId}`;

  return sendResendEmail({
    to: [params.toEmail],
    subject: `Declined: ${params.documentTitle}`,
    html,
    text,
  });
}
