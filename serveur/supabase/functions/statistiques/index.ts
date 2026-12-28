// Fonction « statistiques » : lit les visites du site public (lescurieuses.org) chez GoatCounter
// et les rend à l'onglet Administration › Statistiques.
// La clé GoatCounter reste dans les secrets de Supabase (GOATCOUNTER_TOKEN) : elle n'est jamais envoyée à la page.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const SITE = "https://lescurieuses.goatcounter.com";
const PERIODES = [7, 30, 90];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Qui appelle ? Il doit être connecté et administrateur
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const { data: u } = await admin.auth.getUser(jwt);
  const caller = u?.user?.email?.toLowerCase();
  if (!caller) return json({ error: "Non connecté" }, 401);
  const { data: me } = await admin.from("members").select("is_admin").eq("email", caller).maybeSingle();
  if (!me?.is_admin) return json({ error: "Réservé aux administrateurs" }, 403);

  const token = (Deno.env.get("GOATCOUNTER_TOKEN") ?? "").trim();
  if (!token) return json({ error: "GOATCOUNTER_TOKEN manquant", setup: true }, 503);

  const body = await req.json().catch(() => ({}));
  const days = PERIODES.includes(body.days) ? body.days : 30;

  // GoatCounter compte à l'heure : du premier jour à minuit (UTC) jusqu'à l'heure suivante
  const HEURE = 3600e3, now = Date.now();
  const start = new Date(Math.floor(now / 864e5) * 864e5 - (days - 1) * 864e5);
  const end = new Date(Math.ceil(now / HEURE) * HEURE);
  const lire = async (chemin: string, plus: Record<string, string> = {}) => {
    const q = new URLSearchParams({ start: start.toISOString(), end: end.toISOString(), ...plus });
    const r = await fetch(`${SITE}/api/v0/stats/${chemin}?${q}`, {
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "GoatCounter refuse la clé (GOATCOUNTER_TOKEN)" : `GoatCounter ${r.status} (${chemin}) ${(await r.text()).slice(0, 200)}`);
    return await r.json();
  };

  try {
    // 4 lectures : la limite de GoatCounter est de 4 par seconde
    const [total, hits, refs, lieux] = await Promise.all([
      lire("total"), lire("hits", { limit: "10" }), lire("toprefs", { limit: "8" }), lire("locations", { limit: "8" }),
    ]);
    const parJour = new Map((total.stats ?? []).map((x: { day: string; daily: number }) => [String(x.day).slice(0, 10), x.daily || 0]));
    const liste = (x: { stats?: { id?: string; name: string; count: number }[] }) => (x.stats ?? []).filter((s) => s.count > 0).map((s) => ({ id: s.id || "", name: s.name || "", count: s.count }));
    return json({
      days,
      total: total.total ?? 0,
      // Un jour sans visite compte pour zéro
      byDay: Array.from({ length: days }, (_, i) => {
        const day = new Date(start.getTime() + i * 864e5).toISOString().slice(0, 10);
        return { day, count: parJour.get(day) ?? 0 };
      }),
      pages: (hits.hits ?? []).filter((p: { event?: boolean }) => !p.event)
        .map((p: { path: string; title?: string; count: number }) => ({ path: p.path, title: p.title || "", count: p.count })),
      refs: liste(refs),
      places: liste(lieux),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(msg);
    return json({ error: msg }, 502);
  }
});
