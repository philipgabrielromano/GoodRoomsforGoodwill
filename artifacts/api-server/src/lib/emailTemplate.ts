import type { BrandingRow } from "@workspace/db";

export interface EmailContent {
  /** Greeting line above the body, e.g. "Hi Jane,". Optional. */
  greeting?: string;
  /** One-line lead/intro shown right under the heading. */
  intro?: string;
  /** Body paragraphs (rendered as <p> blocks). */
  paragraphs?: string[];
  /** Key/value details rendered as a small definition list. */
  details?: Array<{ label: string; value: string }>;
  /** Optional primary call-to-action button. */
  cta?: { url: string; label: string };
  /** Closing line(s) at the bottom of the body. */
  outro?: string;
}

const DEFAULT_PRIMARY = "221 83% 53%";
const DEFAULT_BG = "40 20% 97%";

function hslToHex(hsl: string | null | undefined, fallback: string): string {
  const m = /^\s*(\d{1,3})\s+(\d{1,3})%\s+(\d{1,3})%\s*$/.exec(hsl ?? "");
  if (!m) return fallback;
  const h = Number(m[1]) / 360;
  const s = Number(m[2]) / 100;
  const l = Number(m[3]) / 100;
  let r: number, g: number, b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (p: number, q: number, t: number): number => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  const toHex = (x: number) => {
    const v = Math.round(x * 255).toString(16);
    return v.length === 1 ? "0" + v : v;
  };
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function readableTextColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#ffffff";
  const r = parseInt(m[1].slice(0, 2), 16) / 255;
  const g = parseInt(m[1].slice(2, 4), 16) / 255;
  const b = parseInt(m[1].slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return L > 0.55 ? "#1a1a1a" : "#ffffff";
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getPublicBaseUrl(): string {
  const explicit = process.env.APP_PUBLIC_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  const devDomain = process.env.REPLIT_DEV_DOMAIN;
  if (devDomain) return `https://${devDomain}`;
  return "";
}

function absoluteLogoUrl(logoUrl: string | null | undefined): string | null {
  if (!logoUrl) return null;
  if (/^https?:\/\//i.test(logoUrl)) return logoUrl;
  const base = getPublicBaseUrl();
  if (!base) return null;
  const path = logoUrl.startsWith("/") ? logoUrl : `/${logoUrl}`;
  return `${base}${path}`;
}

export interface RenderedEmail {
  html: string;
  text: string;
}

export function renderBrandedEmail(
  branding: BrandingRow | null,
  subject: string,
  content: EmailContent,
): RenderedEmail {
  const appName = branding?.appName || "Room Booking";
  const primaryHex = hslToHex(branding?.primaryColor, "#3b82f6");
  const accentHex = hslToHex(branding?.accentColor1, "#22c55e");
  const bgHex = hslToHex(branding?.backgroundColor, "#f7f5f0");
  void accentHex;
  void DEFAULT_PRIMARY;
  void DEFAULT_BG;
  const onPrimaryHex = readableTextColor(primaryHex);
  const logoSrc = absoluteLogoUrl(branding?.logoUrl);
  const footer = branding?.emailFooter?.trim() || `Sent automatically by ${appName}. Please do not reply directly to this message unless instructed.`;

  // ── HTML ──
  const preheader = escapeHtml(content.intro || subject);
  const greetingHtml = content.greeting ? `<p style="margin:0 0 16px;font-size:16px;color:#1a1a1a;">${escapeHtml(content.greeting)}</p>` : "";
  const introHtml = content.intro ? `<p style="margin:0 0 20px;font-size:16px;line-height:1.6;color:#374151;">${escapeHtml(content.intro)}</p>` : "";
  const paragraphsHtml = (content.paragraphs ?? [])
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#374151;">${escapeHtml(p)}</p>`)
    .join("");
  const detailsHtml = content.details && content.details.length > 0
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:8px 0 20px;border-collapse:separate;border-spacing:0;background:#fafafa;border:1px solid #e5e7eb;border-radius:8px;">
         <tbody>
           ${content.details.map((d, i) => `
             <tr>
               <td style="padding:10px 14px;font-size:13px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;width:36%;${i < content.details!.length - 1 ? "border-bottom:1px solid #e5e7eb;" : ""}">${escapeHtml(d.label)}</td>
               <td style="padding:10px 14px;font-size:14px;color:#111827;${i < content.details!.length - 1 ? "border-bottom:1px solid #e5e7eb;" : ""}">${escapeHtml(d.value)}</td>
             </tr>`).join("")}
         </tbody>
       </table>`
    : "";
  const ctaHtml = content.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
         <tr><td>
           <a href="${escapeHtml(content.cta.url)}" style="display:inline-block;background:${primaryHex};color:${onPrimaryHex};text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:8px;font-family:'Lato',Arial,sans-serif;">${escapeHtml(content.cta.label)}</a>
         </td></tr>
       </table>`
    : "";
  const outroHtml = content.outro ? `<p style="margin:24px 0 0;font-size:14px;line-height:1.6;color:#6b7280;">${escapeHtml(content.outro)}</p>` : "";

  const logoBlock = logoSrc
    ? `<img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(appName)}" height="40" style="display:block;height:40px;width:auto;max-width:200px;border:0;outline:none;text-decoration:none;">`
    : `<span style="display:inline-block;color:${onPrimaryHex};font-family:'Lato',Arial,sans-serif;font-weight:700;font-size:20px;letter-spacing:-0.01em;">${escapeHtml(appName)}</span>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${bgHex};font-family:'Lato',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${preheader}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${bgHex};">
  <tr>
    <td align="center" style="padding:32px 12px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="max-width:600px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.06),0 1px 2px rgba(0,0,0,0.04);">
        <tr>
          <td style="background:${primaryHex};padding:22px 28px;">
            ${logoBlock}
          </td>
        </tr>
        <tr>
          <td style="padding:32px 28px 8px;">
            <h1 style="margin:0 0 18px;font-size:22px;line-height:1.3;font-weight:700;color:#111827;font-family:'Lato',Arial,sans-serif;">${escapeHtml(subject.replace(/^\[[^\]]+\]\s*/, ""))}</h1>
            ${greetingHtml}
            ${introHtml}
            ${detailsHtml}
            ${paragraphsHtml}
            ${ctaHtml}
            ${outroHtml}
          </td>
        </tr>
        <tr>
          <td style="padding:24px 28px 28px;border-top:1px solid #f0f0f0;">
            <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">${escapeHtml(footer)}</p>
          </td>
        </tr>
      </table>
      <p style="margin:14px 0 0;font-size:11px;color:#9ca3af;font-family:'Lato',Arial,sans-serif;">${escapeHtml(appName)}</p>
    </td>
  </tr>
</table>
</body>
</html>`;

  // ── Plain text fallback ──
  const textParts: string[] = [];
  textParts.push(appName.toUpperCase());
  textParts.push("=".repeat(Math.min(appName.length, 40)));
  textParts.push("");
  textParts.push(subject.replace(/^\[[^\]]+\]\s*/, ""));
  textParts.push("");
  if (content.greeting) textParts.push(content.greeting, "");
  if (content.intro) textParts.push(content.intro, "");
  if (content.details && content.details.length > 0) {
    for (const d of content.details) textParts.push(`${d.label}: ${d.value}`);
    textParts.push("");
  }
  if (content.paragraphs && content.paragraphs.length > 0) {
    for (const p of content.paragraphs) {
      textParts.push(p, "");
    }
  }
  if (content.cta) {
    textParts.push(`${content.cta.label}: ${content.cta.url}`, "");
  }
  if (content.outro) textParts.push(content.outro, "");
  textParts.push("--");
  textParts.push(footer);
  const text = textParts.join("\n");

  return { html, text };
}
