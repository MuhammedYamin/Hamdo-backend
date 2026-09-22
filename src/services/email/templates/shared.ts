// ─────────────────────────────────────────────
// HTML escaping
// ─────────────────────────────────────────────

/**
 * Escape a string for safe interpolation into HTML text OR quoted
 * attribute values. Escapes the five characters that matter for both
 * contexts: & < > " '.
 *
 * Order matters: `&` MUST be replaced first. If we replaced `<` first,
 * a string like `&lt;` would become `&amp;lt;` on a second pass — which
 * is actually what we want (the source was `&lt;` literally, and we
 * produce the HTML for it). The naive-but-correct rule is: escape the
 * ampersand FIRST so subsequent escapes do not re-escape each other.
 *
 * Why every user value goes through this:
 *   - Names can contain `<`, `"`, `'`, or full `<script>` tags. Even
 *     though most webmail clients strip scripts, they DO render HTML
 *     in email bodies. Unescaped user input in the HTML body is a
 *     stored-XSS vector against any webmail client with weak filtering
 *     (and there are plenty). We do not get to assume the client.
 *   - Email clients that rewrite URLs and quote attributes will happily
 *     break out of `href="..."` if `"` is not escaped.
 *
 * Non-ASCII (Arabic, Kannada, Malayalam, emoji) is passed through
 * unchanged — modern email is UTF-8, and escaping is not transliteration.
 *
 * This is a pure function with no allocation beyond the replace chain.
 * A 100 KB input produces a 100 KB+ output; the length cap is the
 * caller's job (templates cap names at 100 chars via Zod before
 * rendering).
 */
export const escapeHtml = (input: string): string => {
  if (typeof input !== 'string') return '';
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

// ─────────────────────────────────────────────
// Layout wrapper
// ─────────────────────────────────────────────

/**
 * Wrap a body fragment in a consistent Hamdoo-branded email shell.
 *
 * Design choices and why:
 *   - Tables, not flex/grid. Outlook (Windows desktop, 2013-2021) uses
 *     the Word rendering engine and does not support modern CSS layout.
 *     Tables are the only layout primitive that works everywhere.
 *   - Inline styles only. Most webmail clients strip <style> tags and
 *     external stylesheets. Inline is the only reliable mechanism.
 *   - Fixed max-width 560px. Standard for transactional email; renders
 *     well on phones and desktop.
 *   - Preheader (hidden preview text): the snippet Gmail/Apple Mail
 *     shows next to the subject in the inbox list. Without it, inboxes
 *     pick the first visible text — which for us would be "Hamdoo" and
 *     be useless. We set it via display:none + max-height:0.
 *   - Color palette: teal-700 (#0f766e) for brand accent — reads as
 *     calm/serious, contrasts well on white, and matches the mobile
 *     app's Ilm section accent.
 *   - The footer is generic. Unsubscribe links are NOT included because
 *     these are transactional emails (verification, password reset) —
 *     CAN-SPAM exempts them. Adding unsubscribe would be misleading.
 *
 * `bodyHtml` is NOT escaped here — the caller already escaped any user
 * values it interpolated. The template authors own that contract.
 */
export const renderEmailLayout = (opts: {
  preheader: string;
  bodyHtml: string;
}): string => {
  const preheader = escapeHtml(opts.preheader);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>Hamdoo</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;-webkit-font-smoothing:antialiased;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preheader}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f4f5;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.06);">
<tr><td style="padding:32px 32px 8px 32px;">
<div style="font-size:22px;font-weight:700;color:#0f766e;letter-spacing:-0.5px;">Hamdoo</div>
</td></tr>
<tr><td style="padding:8px 32px 32px 32px;font-size:16px;line-height:1.65;color:#18181b;">
${opts.bodyHtml}
</td></tr>
<tr><td style="padding:20px 32px;background:#fafafa;border-top:1px solid #e4e4e7;font-size:12px;line-height:1.5;color:#71717a;text-align:center;">
Sent by Hamdoo. If you did not request this, you can safely ignore it.
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
};
