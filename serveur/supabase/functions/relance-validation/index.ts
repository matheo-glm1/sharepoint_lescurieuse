// Fonction « relance-validation » : chaque matin, un e-mail aux personnes qui n'ont pas répondu
// à une demande de validation depuis 3 jours. Une relance tous les 3 jours, 3 relances au plus.
// Les personnes qui ont coupé le résumé du lundi (weekly_digest = false) ne sont pas relancées.
// Déclenchée par une tâche planifiée Supabase (pg_cron), protégée par un secret (CRON_SECRET, ou à défaut le secret « cron_secret » du coffre Vault).
import { createClient } from "npm:@supabase/supabase-js@2";
import { esc, json, layout, sendMail } from "../_commun/mail.ts";

const DELAY_DAYS = 3;
const MAX_REMINDERS = 3;

Deno.serve(async (req) => {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // Secret partagé avec la tâche planifiée : CRON_SECRET s'il existe, sinon celui que la base garde dans Vault
  const secret = Deno.env.get("CRON_SECRET") || (await admin.rpc("cron_secret")).data;
  if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ error: "Interdit" }, 403);

  const site = (Deno.env.get("SITE_URL") ?? "").replace(/#.*$/, "");
  const limit = new Date(Date.now() - DELAY_DAYS * 864e5).toISOString();

  const { data: rows, error } = await admin.from("document_approvals")
    .select("id, approver_email, requested_by, created_at, reminded_at, reminders, documents(id, name, folder_id, deleted_at)")
    .is("decision", null).lt("created_at", limit).lt("reminders", MAX_REMINDERS)
    .or(`reminded_at.is.null,reminded_at.lt.${limit}`);
  if (error) return json({ error: error.message }, 500);

  const { data: members } = await admin.from("members").select("email, display_name, weekly_digest");
  const who = new Map((members ?? []).map((m) => [m.email, m]));
  const name = (e: string) => who.get(e)?.display_name || e;

  // Une seule relance par personne, qui liste tous ses documents en attente
  const byPerson = new Map<string, any[]>();
  for (const r of rows ?? []) {
    const doc = (r as any).documents;
    const m = who.get(r.approver_email);
    if (!doc || doc.deleted_at || !m || m.weekly_digest === false) continue;
    (byPerson.get(r.approver_email) ?? byPerson.set(r.approver_email, []).get(r.approver_email)!).push({ ...r, doc });
  }

  let sent = 0;
  for (const [email, list] of byPerson) {
    const days = (s: string) => Math.floor((Date.now() - new Date(s).getTime()) / 864e5);
    const link = (r: any) => site ? `${site}#${new URLSearchParams({ ...(r.doc.folder_id ? { dossier: r.doc.folder_id } : {}), doc: r.doc.id })}` : "";
    const items = list.map((r) =>
      `<li style="margin-bottom:8px">${link(r) ? `<a href="${esc(link(r))}" style="color:#2D1B69;font-weight:bold">${esc(r.doc.name)}</a>` : `<strong>${esc(r.doc.name)}</strong>`}
       <span style="color:#6B6485">· demandé par ${esc(name(r.requested_by))} il y a ${days(r.created_at)} jours</span></li>`).join("");
    const html = layout(list.length > 1 ? `${list.length} documents attendent votre validation` : "Un document attend votre validation",
      `<p style="line-height:1.6">Bonjour ${esc(name(email) === email ? "" : name(email))},</p>
       <p style="line-height:1.6">On vous a demandé de valider ${list.length > 1 ? "ces documents" : "ce document"}, et l'équipe attend votre avis :</p>
       <ul style="line-height:1.5;padding-left:20px">${items}</ul>
       <p style="line-height:1.6">Ouvrez le document, puis l'onglet <strong>Validation</strong> : « Approuver », ou « Refuser » avec un mot pour expliquer ce qu'il faut corriger.</p>`,
      site ? { label: "Ouvrir l'espace documents", url: site + "#vue=ma-semaine" } : undefined);
    const text = `Bonjour,\n\nCes documents attendent votre validation :\n${list.map((r) =>
      `- ${r.doc.name} (demandé par ${name(r.requested_by)} il y a ${days(r.created_at)} jours) ${link(r)}`).join("\n")}\n\nOuvrez le document, onglet Validation.`;
    try {
      await sendMail(email, list.length > 1 ? "Rappel : des documents attendent votre validation" : `Rappel : « ${list[0].doc.name} » attend votre validation`, html, text);
      const now = new Date().toISOString();
      for (const r of list) await admin.from("document_approvals").update({ reminded_at: now, reminders: (r.reminders ?? 0) + 1 }).eq("id", r.id);
      sent++;
    } catch (err) { console.error(email, err); }
  }
  return json({ sent, waiting: (rows ?? []).length });
});
