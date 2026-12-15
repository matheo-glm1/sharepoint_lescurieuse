// Envoi d'e-mails, partagé par les fonctions.
// Par Gmail si GMAIL_USER et GMAIL_APP_PASSWORD sont dans les secrets (SMTP, port 465),
// sinon par Resend (https://resend.com).
import nodemailer from "npm:nodemailer@6";
export const SITE_NAME = "Les Curieuses · Documents";

const gmailUser = () => Deno.env.get("GMAIL_USER") ?? "";
const gmailPass = () => (Deno.env.get("GMAIL_APP_PASSWORD") ?? "").replace(/\s+/g, "");
export const mailReady = () => !!(gmailUser() && gmailPass()) || !!Deno.env.get("RESEND_API_KEY");

export async function sendMail(to: string, subject: string, html: string, text: string) {
  if (gmailUser() && gmailPass()) {
    // Supabase bloque les ports 25 et 587 : on passe par 465 (connexion chiffrée d'emblée)
    const smtp = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: gmailUser(), pass: gmailPass() } });
    try {
      await smtp.sendMail({ from: `Les Curieuses <${gmailUser()}>`, to, subject, html, text });
    } catch (e) {
      throw new Error("Gmail : " + (e instanceof Error ? e.message : String(e)));
    }
    return;
  }
  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("MAIL_FROM") ?? "Les Curieuses <onboarding@resend.dev>";
  if (!key) throw new Error("RESEND_API_KEY manquant (Edge Functions › Secrets)");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status} : ${await r.text()}`);
}

export const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// Gabarit commun : bandeau violet, texte, bouton
export function layout(title: string, bodyHtml: string, button?: { label: string; url: string }) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#FBF8F2;font-family:Arial,Helvetica,sans-serif;color:#1A0F3D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden">
<tr><td style="background:#2D1B69;color:#fff;padding:20px 28px;font-family:Georgia,serif;font-size:22px;font-style:italic">Les Curieuses
<div style="width:40px;height:4px;background:#E8C547;border-radius:2px;margin-top:8px"></div></td></tr>
<tr><td style="padding:28px">
<h1 style="font-family:Georgia,serif;font-weight:normal;font-size:24px;margin:0 0 16px">${esc(title)}</h1>
${bodyHtml}
${button ? `<p style="margin:28px 0 8px"><a href="${esc(button.url)}" style="background:#2D1B69;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold;display:inline-block">${esc(button.label)}</a></p>` : ""}
</td></tr>
<tr><td style="padding:16px 28px;background:#F4F2F8;color:#6B6485;font-size:12px">Les Curieuses, association loi 1901. Vous recevez ce message parce que vous avez accès à l'espace documents de l'association.</td></tr>
</table></td></tr></table></body></html>`;
}

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
