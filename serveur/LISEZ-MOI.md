# E-mails automatiques : invitations et résumé de la semaine

L'espace documents fonctionne sans cette partie. Tant qu'elle n'est pas installée :

- l'ajout d'un membre crée son compte et affiche un message prêt à envoyer (lien et mot de passe), à transmettre vous-même ;
- le résumé hebdomadaire n'est pas envoyé.

Une fois installée :

- **Invitations** : quand un administrateur invite une personne (Membres › Inviter, ou Partager avec une nouvelle adresse), elle reçoit un e-mail avec le lien du site et un mot de passe tiré au sort. Elle choisit le sien à la première connexion.
- **Résumé du lundi** : chaque membre reçoit un e-mail qui liste :
  - les nouveaux documents qu'il peut voir ;
  - les commentaires où on l'a mentionné ;
  - les documents qu'on lui a demandé de relire.

  Une personne qui n'a rien de neuf ne reçoit rien.

Comptez environ 20 minutes. Tout est gratuit aux volumes d'une association.

---

## Étape 0 : mettre la base à jour

Faites d'abord la mise à jour de la base :

1. Ouvrez Paramètres › Maintenance › « Copier le script ».
2. Collez le script dans Supabase › SQL Editor, puis cliquez sur Run.

Ce script crée la fonction `digest_for` qu'utilise le résumé.

## Étape 1 : créer un compte Resend (service d'envoi d'e-mails)

1. Créez un compte gratuit sur https://resend.com (3 000 e-mails par mois, 100 par jour).
2. Dans **Domains**, ajoutez le domaine de l'association (`lescurieuses.eu`) et ajoutez chez votre hébergeur de nom de domaine les lignes DNS qu'il indique. Comptez quelques minutes à quelques heures.
   - Sans domaine vérifié, Resend n'envoie **qu'à votre propre adresse**. C'est pratique pour tester, mais pas suffisant pour inviter.
3. Dans **API Keys**, créez une clé (droit « Sending access ») et copiez-la. Elle commence par `re_`.

## Étape 2 : enregistrer les secrets dans Supabase

Dans Supabase, ouvrez **Edge Functions › Secrets** et ajoutez ces quatre secrets :

| Nom | Valeur |
| --- | --- |
| `RESEND_API_KEY` | la clé `re_…` de l'étape 1 |
| `MAIL_FROM` | `Les Curieuses <documents@lescurieuses.eu>`, avec une adresse du domaine vérifié |
| `SITE_URL` | `https://matheo-glm1.github.io/sharepoint_lescurieuse/` : lien mis dans les e-mails. Cette adresse redirige vers `https://lescurieuses.eu/` ; elle est gardée tant que le nom de domaine, trop récent, est écarté par les filtres anti-hameçonnage (Microsoft 365) |
| `CRON_SECRET` | facultatif : sans lui, les fonctions planifiées utilisent le secret que `supabase/taches-planifiees.sql` fait tirer au sort par la base (coffre Vault) |

### Envoyer par Gmail plutôt que par Resend

Si les secrets `GMAIL_USER` et `GMAIL_APP_PASSWORD` existent, les e-mails partent de cette adresse Gmail (serveur `smtp.gmail.com`, port 465) au lieu de Resend.

| Nom | Valeur |
| --- | --- |
| `GMAIL_USER` | `lescurieuses2026@gmail.com` |
| `GMAIL_APP_PASSWORD` | un mot de passe d'application Google (16 lettres), pas le mot de passe du compte |

Pour l'obtenir : compte Google › Sécurité › activez la validation en deux étapes, puis ouvrez https://myaccount.google.com/apppasswords, nommez-le « Supabase » et copiez les 16 lettres. Gmail limite l'envoi à environ 500 e-mails par jour.

`SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` sont fournis automatiquement par Supabase : ne les ajoutez pas.

## Étape 3 : déployer les deux fonctions

### Option A : depuis le navigateur (le plus simple)

Dans Supabase, ouvrez **Edge Functions › Deploy a new function › Via Editor**.

1. **Nom `invitation`** :
   1. Créez un fichier `mail.ts` et collez-y le contenu de `supabase/functions/_commun/mail.ts`.
   2. Dans `index.ts`, collez le contenu de `supabase/functions/invitation/index.ts`.
   3. Dans `index.ts`, remplacez `"../_commun/mail.ts"` par `"./mail.ts"`.
   4. Cliquez sur Deploy.
2. **Nom `resume-hebdo`** : même chose, avec `supabase/functions/resume-hebdo/index.ts`.
3. Pour `resume-hebdo`, ouvrez ses réglages (**Details**) et **désactivez « Enforce JWT verification »**.
   - Cette fonction est protégée par `CRON_SECRET` à la place.
   - Faites de même pour `invitation` : cette option n'accepte que les anciens jetons et bloquerait les administrateurs. La fonction vérifie elle-même que la personne est connectée et administratrice.

### Option B : avec l'outil en ligne de commande Supabase

Ouvrez un terminal dans le dossier `serveur`, puis lancez ces commandes :

```
npx supabase login
npx supabase link --project-ref VOTRE_REF_PROJET
npx supabase functions deploy invitation --no-verify-jwt
npx supabase functions deploy resume-hebdo --no-verify-jwt
```

## Étape 4 : tester les invitations

1. Dans l'espace documents, ouvrez Membres › Inviter et invitez votre propre adresse secondaire.
2. Le message de confirmation doit dire : « Un e-mail a été envoyé à … avec le lien du site et un mot de passe. »

Si ce n'est pas le cas, consultez **Edge Functions › invitation › Logs** dans Supabase.

## Étape 5 : programmer le résumé du lundi

**Le plus simple** : collez le contenu de `supabase/taches-planifiees.sql` dans **SQL Editor** et cliquez sur Run. Il active pg_cron et pg_net, fait tirer au sort le secret par la base et programme le résumé du lundi et les rappels de validation. La suite de cette étape décrit l'ancienne méthode, avec `CRON_SECRET`.

Dans Supabase, ouvrez **Database › Extensions** et activez **pg_cron** et **pg_net**.

Ensuite, dans **SQL Editor**, lancez le script suivant. Remplacez d'abord :

- `VOTRE_REF_PROJET` par l'identifiant de votre projet ;
- `VOTRE_CRON_SECRET` par la valeur choisie à l'étape 2.

```sql
select cron.schedule(
  'resume-hebdo',
  '0 7 * * 1',  -- chaque lundi à 7 h (heure UTC, soit 8 h ou 9 h en France)
  $$
  select net.http_post(
    url     := 'https://VOTRE_REF_PROJET.supabase.co/functions/v1/resume-hebdo',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'VOTRE_CRON_SECRET'),
    body    := '{}'::jsonb
  );
  $$
);
```

**Pour tester tout de suite**, lancez uniquement la partie `select net.http_post(...)` dans SQL Editor. Les e-mails partent en quelques secondes.

**Pour arrêter le résumé**, lancez `select cron.unschedule('resume-hebdo');`

**Pour qu'une personne ne reçoive plus le résumé**, lancez `update members set weekly_digest = false where email = 'adresse@exemple.fr';`

## Ce qui est envoyé, et à qui

- Les e-mails partent du domaine de l'association, par Resend.
- Le résumé respecte les droits : une personne ne voit dans son e-mail que les documents qu'elle peut ouvrir sur le site.
- Les adresses ne sont transmises qu'à Resend, et uniquement pour l'envoi.

## Relances de validation et liens externes (base v14)

Avant tout, lancez la mise à jour de la base : Paramètres › Maintenance › « Copier le script », puis Run dans SQL Editor.

### Déployer les deux nouvelles fonctions

Comme à l'étape 3 (Option A : `mail.ts` à côté, et `"../_commun/mail.ts"` remplacé par `"./mail.ts"`) :

- **`relance-validation`** : `supabase/functions/relance-validation/index.ts`. Désactivez « Enforce JWT verification » : elle est protégée par `CRON_SECRET`.
- **`lien-public`** : `supabase/functions/lien-public/index.ts`. Désactivez aussi « Enforce JWT verification » : les personnes extérieures n'ont pas de compte. La fonction ne donne accès qu'au document du lien, et seulement avant sa date d'expiration.

Avec l'outil en ligne de commande :

```
npx supabase functions deploy relance-validation --no-verify-jwt
npx supabase functions deploy lien-public --no-verify-jwt
```

### Programmer les relances (chaque matin)

Une personne qui n'a pas répondu à une demande de validation depuis 3 jours reçoit un rappel, puis un autre tous les 3 jours (3 au plus). Celles qui ont coupé le résumé du lundi (`weekly_digest = false`) ne sont pas relancées.

```sql
select cron.schedule(
  'relance-validation',
  '0 7 * * *',  -- chaque jour à 7 h (UTC)
  $$
  select net.http_post(
    url     := 'https://VOTRE_REF_PROJET.supabase.co/functions/v1/relance-validation',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'VOTRE_CRON_SECRET'),
    body    := '{}'::jsonb
  );
  $$
);
```

Pour arrêter : `select cron.unschedule('relance-validation');`

## Statistiques du site public (GoatCounter)

L'onglet Administration › Statistiques affiche les visites de `lescurieuses.org`, comptées par GoatCounter (compte `lescurieuses`). La clé reste sur le serveur : la page ne la voit jamais.

1. Sur https://lescurieuses.goatcounter.com, cliquez sur votre adresse en haut, puis **API**. Créez une clé avec le seul droit de lecture des statistiques (« Read statistics ») et copiez-la.
2. Dans Supabase, ouvrez **Edge Functions › Secrets** et ajoutez `GOATCOUNTER_TOKEN` avec cette clé.
3. Déployez la fonction **`statistiques`** (`supabase/functions/statistiques/index.ts`) comme à l'étape 3, Option A : `mail.ts` à côté, et `"../_commun/mail.ts"` remplacé par `"./mail.ts"`. Désactivez « Enforce JWT verification » : la fonction vérifie elle-même que la personne est administratrice.

Avec l'outil en ligne de commande :

```
npx supabase functions deploy statistiques --no-verify-jwt
```

## Mot de passe oublié

Le lien « Mot de passe oublié ? » de la page de connexion demande à Supabase d'envoyer un e-mail. Par défaut, Supabase n'écrit **qu'aux adresses de l'équipe du projet** : il faut donc lui indiquer le compte Resend de l'étape 1, une seule fois.

1. Dans Supabase, ouvrez **Authentication › URL Configuration**. Mettez l'adresse du site dans **Site URL**, et la même adresse dans **Redirect URLs**.
2. Ouvrez les réglages d'e-mail de **Authentication** et activez **Custom SMTP** :
   - Host : `smtp.resend.com`, port : `465`
   - Username : `resend`
   - Password : votre clé Resend (ne la mettez nulle part ailleurs)
   - Sender email : une adresse du domaine vérifié dans Resend
3. Dans les modèles d'e-mail, vous pouvez traduire en français celui de réinitialisation du mot de passe. Gardez `{{ .ConfirmationURL }}` : c'est le lien.

**Pour tester** : déconnectez-vous, cliquez sur « Mot de passe oublié ? », puis ouvrez le lien reçu. Le site demande un nouveau mot de passe. Si la double authentification est activée, il demande d'abord le code.

Tant que ce réglage n'est pas fait, la plupart des membres ne recevront pas cet e-mail. Un administrateur peut seulement renvoyer une invitation aux personnes qui n'ont pas encore choisi leur mot de passe.
