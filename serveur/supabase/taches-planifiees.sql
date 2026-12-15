-- Tâches planifiées : rappels de validation (chaque jour) et résumé du lundi.
-- À lancer une fois dans Supabase › SQL Editor. Relancer le script ne crée pas de doublon.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Secret partagé entre pg_cron et les fonctions, tiré au sort par la base et rangé dans Vault :
-- personne n'a à le taper, et il ne quitte pas Supabase.
do $do$ begin
  if not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_secret', 'Secret entre pg_cron et les fonctions relance-validation et resume-hebdo');
  end if;
end $do$;

-- Lecture du secret par les fonctions (clé serveur uniquement)
create or replace function public.cron_secret() returns text
language sql security definer set search_path = '' as $f$
  select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'
$f$;
revoke all on function public.cron_secret() from public, anon, authenticated;
grant execute on function public.cron_secret() to service_role;

-- Chaque lundi à 7 h UTC (8 h ou 9 h en France)
select cron.schedule('resume-hebdo', '0 7 * * 1', $c$
  select net.http_post(
    url := 'https://azmhfpjlttfuppzuzfcq.supabase.co/functions/v1/resume-hebdo',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb);
$c$);

-- Chaque jour à 7 h UTC
select cron.schedule('relance-validation', '0 7 * * *', $c$
  select net.http_post(
    url := 'https://azmhfpjlttfuppzuzfcq.supabase.co/functions/v1/relance-validation',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb);
$c$);

select jobname, schedule, active from cron.job order by jobname;
