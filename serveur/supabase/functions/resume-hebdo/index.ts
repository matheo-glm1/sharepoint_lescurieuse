// Fonction « resume-hebdo » : chaque lundi, un e-mail à chaque membre avec ce qui l'attend
// (nouveaux documents qu'il peut voir, mentions, relectures, validations demandées, échéances proches).
// Rien à dire = pas d'e-mail.
// Déclenchée par une tâche planifiée Supabase (pg_cron), protégée par un secret (CRON_SECRET, ou à défaut le secret « cron_secret » du coffre Vault).
import { createClient } from "npm:@supabase/supabase-js@2";
import { esc, json, layout, sendMail } from "../_commun/mail.ts";

Deno.serve(async (req) => {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // Secret partagé avec la tâche planifiée : CRON_SECRET s'il existe, sinon celui que la base garde dans Vault
  const secret = Deno.env.get("CRON_SECRET") || (await admin.rpc("cron_secret")).data;
  if (!secret || req.headers.get("x-cron-secret") !== secret) return json({ error: "Interdit" }, 403);

  const site = Deno.env.get("SITE_URL") ?? "";
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const { data: members, error } = await admin.from("members").select("email, display_name, weekly_digest");
  if (error) return json({ error: error.message }, 500);

  let sent = 0;
  for (const m of members ?? []) {
    if (m.weekly_digest === false) continue;
    const { data: d, error: e } = await admin.rpc("digest_for", { target: m.email, since });
    if (e || !d) { console.error(m.email, e); continue; }
    const news = d.nouveaux ?? [], mentions = d.mentions ?? [], review = d.relire ?? [];
    const approve = d.valider ?? [], due = d.echeances ?? []; // base v13
    if (!news.length && !mentions.length && !review.length && !approve.length && !due.length) continue;

    const parts: string[] = [], text: string[] = [];
    const day = (s: string) => new Date(s + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
    if (due.length) {
      const late = due.filter((x: any) => x.retard).length;
      parts.push(`<h2 style="font-size:16px;color:#C2414F">Vos échéances${late ? ` : ${late} en retard` : ""} (${due.length})</h2><ul>${due.map((x: any) =>
        `<li>${x.retard ? '<strong style="color:#C2414F">En retard</strong> · ' : ""}${esc(x.nom)} <span style="color:#6B6485">· ${x.type === "tache" ? "tâche" : "document"}, pour le ${esc(day(x.date))}</span></li>`).join("")}</ul>`);
      text.push("Vos échéances :\n" + due.map((x: any) => `- ${x.retard ? "[EN RETARD] " : ""}${x.nom} (pour le ${day(x.date)})`).join("\n"));
    }
    if (approve.length) {
      parts.push(`<h2 style="font-size:16px;color:#7A5B00">À valider par vous (${approve.length})</h2><ul>${approve.map((x: any) =>
        `<li>${esc(x.nom)} <span style="color:#6B6485">· demandé par ${esc(x.par)}</span></li>`).join("")}</ul>`);
      text.push("À valider par vous :\n" + approve.map((x: any) => `- ${x.nom} (demandé par ${x.par})`).join("\n"));
    }
    if (review.length) {
      parts.push(`<h2 style="font-size:16px;color:#7A5B00">À relire par vous (${review.length})</h2><ul>${review.map((n: string) => `<li>${esc(n)}</li>`).join("")}</ul>`);
      text.push("À relire par vous :\n" + review.map((n: string) => "- " + n).join("\n"));
    }
    if (mentions.length) {
      parts.push(`<h2 style="font-size:16px;color:#2D1B69">On vous a mentionné (${mentions.length})</h2><ul>${mentions.map((c: any) =>
        `<li><strong>${esc(c.par)}</strong> sur « ${esc(c.doc)} » : <em>${esc(c.texte)}</em></li>`).join("")}</ul>`);
      text.push("On vous a mentionné :\n" + mentions.map((c: any) => `- ${c.par} sur « ${c.doc} » : ${c.texte}`).join("\n"));
    }
    if (news.length) {
      parts.push(`<h2 style="font-size:16px;color:#2D1B69">Nouveaux documents (${news.length})</h2><ul>${news.map((n: any) =>
        `<li>${esc(n.nom)}${n.dossier ? ` <span style="color:#6B6485">· ${esc(n.dossier)}</span>` : ""}</li>`).join("")}</ul>`);
      text.push("Nouveaux documents :\n" + news.map((n: any) => `- ${n.nom}${n.dossier ? " (" + n.dossier + ")" : ""}`).join("\n"));
    }
    const hello = `<p>Bonjour ${esc(m.display_name || "")},</p><p>Voici ce qui s'est passé cette semaine dans l'espace documents.</p>`;
    try {
      await sendMail(m.email, "Votre semaine dans l'espace documents des Curieuses",
        layout("Votre résumé de la semaine", hello + parts.join(""), site ? { label: "Ouvrir l'espace documents", url: site } : undefined),
        `Bonjour,\n\nVoici ce qui s'est passé cette semaine.\n\n${text.join("\n\n")}\n\n${site}`);
      sent++;
    } catch (err) { console.error(m.email, err); }
  }
  return json({ sent });
});
