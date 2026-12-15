// Fonction « invitation » : crée le compte des personnes qu'un administrateur vient d'ajouter,
// avec un mot de passe tiré au sort, et leur envoie par e-mail le lien du site et ce mot de passe.
// Il est provisoire : la page demande d'en choisir un autre à la première connexion.
// Chaque invitation tire un nouveau mot de passe, même pour un compte qui existe déjà :
// l'ancien ne marche plus et la personne en choisit un nouveau à sa connexion suivante.
// Le mot de passe n'est ni renvoyé à la page, ni écrit dans les journaux.
// Exception : avec { show: true }, aucun e-mail ne part et le mot de passe est renvoyé à l'administrateur,
// qui le transmet lui-même (bouton « Créer un mot de passe » de la page Membres).
// Appelée par la page (Membres › Inviter, ou Partager avec une nouvelle adresse).
import { createClient } from "npm:@supabase/supabase-js@2";
import { CORS, esc, json, layout, sendMail } from "../_commun/mail.ts";

// 14 caractères, sans ceux qu'on confond (0/O, 1/l/I) : minuscules, majuscules et chiffres
function randomPassword() {
  const sets = ["abcdefghijkmnpqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789"], all = sets.join("");
  const pick = () => {
    const max = 256 - (256 % all.length), b = new Uint8Array(1);
    do crypto.getRandomValues(b); while (b[0] >= max);
    return all[b[0] % all.length];
  };
  for (;;) {
    const pw = Array.from({ length: 14 }, pick).join("");
    if (sets.every((s) => [...pw].some((c) => s.includes(c)))) return pw;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Qui appelle ? Il doit être connecté et administrateur
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const { data: u } = await admin.auth.getUser(jwt);
  const caller = u?.user?.email?.toLowerCase();
  if (!caller) return json({ error: "Non connecté" }, 401);
  const { data: me } = await admin.from("members").select("is_admin, display_name").eq("email", caller).maybeSingle();
  if (!me?.is_admin) return json({ error: "Réservé aux administrateurs" }, 403);

  const body = await req.json().catch(() => ({}));
  const emails: string[] = Array.isArray(body.emails) ? body.emails.map((e: string) => String(e).toLowerCase()).slice(0, 50) : [];
  // SITE_URL d'abord : l'adresse GitHub (connue des filtres anti-hameçonnage) redirige vers le nom de domaine
  const site = String(Deno.env.get("SITE_URL") || body.site || "");
  const show = body.show === true;
  if (!emails.length) return json({ error: "Aucune adresse" }, 400);

  // Seulement des personnes réellement invitées (présentes dans « members »)
  const { data: rows, error: rowsError } = await admin.from("members").select("email, display_name").in("email", emails);
  if (rowsError) return json({ error: rowsError.message }, 500);
  const names = new Map((rows ?? []).map((r) => [r.email, r.display_name || ""]));

  // Sans clé Resend, rien ne peut partir : on s'arrête avant de créer un compte
  if (!show && !Deno.env.get("RESEND_API_KEY")) return json({ passwords: true, sent: [], existing: [], failed: emails, error: "RESEND_API_KEY manquant" }, 503);

  // Comptes qui existent déjà (nouvel envoi, ou personne retirée puis ajoutée à nouveau)
  const accounts = new Map();
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return json({ error: error.message }, 500);
    for (const x of data.users) accounts.set((x.email ?? "").toLowerCase(), x);
    if (data.users.length < 1000) break;
  }

  const from = me.display_name || caller;
  const sent: string[] = [], existing: string[] = [], failed: string[] = [];
  const reasons: Record<string, string> = {}; // raison de chaque échec, affichée à l'administrateur
  const shown: Record<string, string> = {}; // mode « show » : mots de passe rendus à l'administrateur
  for (const to of new Set(emails.filter((e) => names.has(e)))) {
    const old = accounts.get(to);
    let created = "";
    try {
      const password = randomPassword();
      if (!old) {
        const { data, error } = await admin.auth.admin.createUser({ email: to, password, email_confirm: true, user_metadata: { temp_password: true } });
        if (error) throw error;
        created = data.user.id;
      } else {
        const { error } = await admin.auth.admin.updateUserById(old.id, { password, email_confirm: true, user_metadata: { temp_password: true } });
        if (error) throw error;
      }
      if (show) { shown[to] = password; continue; }
      const link = site ? site.replace(/#.*$/, "") + "#connexion=" + encodeURIComponent(to) : "";
      const hello = names.get(to) ? `Bonjour ${names.get(to)},` : "Bonjour,";
      const html = layout("Votre accès à l'espace documents",
        `<p style="line-height:1.6">${esc(hello)}</p>
       <p style="line-height:1.6">${esc(from)} vous a donné accès à l'espace documents des Curieuses : comptes rendus, fiches d'intervention, ressources des pôles…</p>
       <p style="line-height:1.8;background:#F4F2F8;border-radius:12px;padding:14px 18px">Adresse : <strong>${esc(to)}</strong><br>Mot de passe provisoire : <strong style="font-family:Consolas,monospace;font-size:16px">${esc(password)}</strong></p>
       <p style="line-height:1.6">À la première connexion, vous choisirez votre propre mot de passe. Ne transmettez pas ce message.</p>`,
        link ? { label: "Ouvrir l'espace documents", url: link } : undefined);
      const text = `${hello}

${from} vous a donné accès à l'espace documents des Curieuses.

Lien : ${link}
Adresse : ${to}
Mot de passe provisoire : ${password}

À la première connexion, vous choisirez votre propre mot de passe. Ne transmettez pas ce message.`;
      await sendMail(to, "Votre accès à l'espace documents des Curieuses", html, text);
      sent.push(to);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(to, msg);
      reasons[to] = msg.slice(0, 500);
      // Sans e-mail, personne ne connaît ce mot de passe : le compte neuf est annulé pour pouvoir recommencer
      if (created) await admin.auth.admin.deleteUser(created).catch(() => {});
      failed.push(to);
    }
  }
  if (show) return json({ passwords: true, shown, failed, reasons }, Object.keys(shown).length ? 200 : 502);
  return json({ passwords: true, sent, existing, failed, reasons }, failed.length && !sent.length && !existing.length ? 502 : 200);
});
