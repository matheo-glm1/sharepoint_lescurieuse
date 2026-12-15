// Fonction « lien-public » : ouvre un lien de partage temporaire (…#partage=JETON) à une personne
// extérieure, sans compte. Appelée par la page, sans connexion : « Enforce JWT verification » désactivé.
//   { t, action: "info" }        → nom, taille et date d'expiration du document
//   { t, action: "telecharger" } → adresse de téléchargement valable 10 minutes (et +1 au compteur)
// Seul le document du lien est accessible, et seulement avant la date d'expiration.
import { createClient } from "npm:@supabase/supabase-js@2";
import { CORS, json } from "../_commun/mail.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);

  const body = await req.json().catch(() => ({}));
  const t = String(body.t ?? "");
  if (!/^[A-Za-z0-9_-]{32,100}$/.test(t)) return json({ error: "introuvable" }, 404);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: link } = await admin.from("share_links")
    .select("id, label, expires_at, downloads, documents(id, name, size_bytes, mime_type, storage_path, folder_id, deleted_at)")
    .eq("token", t).maybeSingle();
  const doc = (link as any)?.documents;
  if (!link || !doc || doc.deleted_at) return json({ error: "introuvable" }, 404);
  if (new Date(link.expires_at).getTime() < Date.now()) return json({ error: "expire", expires_at: link.expires_at }, 410);

  const info = { name: doc.name, size: doc.size_bytes, type: doc.mime_type, expires_at: link.expires_at, label: link.label };
  if (body.action !== "telecharger") return json(info);

  const { data: signed, error } = await admin.storage.from("documents").createSignedUrl(doc.storage_path, 600, { download: doc.name });
  if (error || !signed) return json({ error: "indisponible" }, 500);
  await admin.from("share_links").update({ downloads: (link.downloads ?? 0) + 1, last_download_at: new Date().toISOString() }).eq("id", link.id);
  await admin.from("activity_log").insert({ action: "lien_telecharge", kind: "document", target_id: doc.id, target_name: doc.name,
    folder_id: doc.folder_id, details: { pour: link.label } });
  return json({ ...info, url: signed.signedUrl });
});
