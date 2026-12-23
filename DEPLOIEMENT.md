# Mise en ligne de Généa

Trois comptes gratuits : **Supabase** (comptes utilisateurs, base de données, fichiers), **GitHub** (code) et **Vercel** (hébergement).
Compter environ 20 minutes. Sans l'étape 1, l'application fonctionne quand même, en mode local (sans compte).

## 1. Supabase : base de données et comptes

1. Créer un compte sur [supabase.com](https://supabase.com), puis **New project**.
   Région conseillée : *West EU (Paris)*. Notez le mot de passe de la base (il ne sert pas à l'application).
2. **SQL Editor → New query** : coller le contenu de [`supabase/schema.sql`](supabase/schema.sql), puis **Run**.
   Cela crée la table des arbres, le stockage des médias et les règles de sécurité (chacun ne voit que ses données).
3. **Authentication → Sign In / Providers → Email** : laisser activé. La connexion se fait par lien magique, sans mot de passe.
4. **Authentication → URL Configuration** :
   - *Site URL* : l'adresse de production (voir étape 3), par ex. `https://genea-m02xime.vercel.app`
   - *Redirect URLs* : ajouter `http://localhost:5173/**` et `https://genea-m02xime.vercel.app/**`
5. **Project Settings → API** : copier *Project URL* et la clé *anon public*, puis créer le fichier `.env.local` :

   ```bash
   cp .env.example .env.local
   ```

   et y coller les deux valeurs. Relancer `npm run dev` : le bouton « 👤 Se connecter » apparaît.

> **E-mails** : le service d'envoi intégré à Supabase est limité à quelques e-mails par heure et réservé aux tests.
> Pour un usage réel, brancher un SMTP gratuit dans **Authentication → Emails → SMTP Settings**,
> par exemple [Brevo](https://www.brevo.com) (300 e-mails/jour) ou [Resend](https://resend.com) (3 000/mois).
> Les modèles **Magic link or OTP** et **Confirm sign up** (**Authentication → Emails → Templates**) doivent contenir
> à la fois `{{ .ConfirmationURL }}` (le lien) et `{{ .Token }}` (le code). Le lien ne fonctionne que dans le navigateur
> où la connexion a été demandée ; le code permet de lire l'e-mail sur un autre appareil (téléphone) et de le saisir
> dans la fenêtre de connexion. La longueur du code se règle dans **Sign In / Providers → Email** (*Email OTP Length*).

Quotas gratuits : 500 Mo de base (des centaines d'arbres), 1 Go de fichiers médias, 50 000 utilisateurs.
Un projet gratuit inactif pendant 7 jours est mis en pause ; il se réactive d'un clic depuis le tableau de bord.

## 2. GitHub : le dépôt

Le dépôt git local est déjà initialisé (branche `main`). Le fichier `.env.local` et le dossier personnel
`Koch_Gunsbach_dossier.md` sont exclus (voir `.gitignore`).

1. Sur [github.com/new](https://github.com/new), avec le compte **m02xime** : créer le dépôt `genea`,
   **privé** de préférence, sans README ni .gitignore (ils existent déjà).
2. Dans ce dossier :

   ```bash
   git add .
   git commit -m "Généa : explorateur et éditeur GEDCOM"
   git remote add origin https://github.com/m02xime/genea.git
   git push -u origin main
   ```

## 3. Vercel : hébergement

1. Se connecter à [vercel.com](https://vercel.com) **avec le compte GitHub m02xime**.
2. **Add New → Project → Import** le dépôt `genea`. Vercel détecte Vite tout seul (voir `vercel.json`).
3. Avant **Deploy**, ouvrir *Environment Variables* et ajouter `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` (mêmes valeurs que `.env.local`).
4. **Deploy**. L'adresse obtenue ressemble à `genea-xxxx.vercel.app` ; on peut la changer dans
   *Settings → Domains* (par ex. `genea-m02xime.vercel.app`, si le nom est libre).
5. Reporter cette adresse dans Supabase (étape 1.4 : *Site URL* et *Redirect URLs*).

Ensuite, chaque `git push` sur `main` redéploie automatiquement le site.

## Nom de domaine

| Option | Coût | Remarque |
| --- | --- | --- |
| `xxx.vercel.app` | gratuit | immédiat, HTTPS inclus : le plus simple |
| `xxx.eu.org` | gratuit | demande sur [nic.eu.org](https://nic.eu.org), validation manuelle (plusieurs semaines) |
| `xxx.fr` / `.com` | ~7 à 12 €/an | chez OVH, Gandi, Cloudflare… puis *Settings → Domains* dans Vercel |

Avec un domaine personnel, l'ajouter aussi dans les *Redirect URLs* de Supabase.

## Fonctionnement de la synchronisation

- Chaque arbre est stocké en texte GEDCOM dans la table `trees` : l'export `.ged` vers Filae reste identique.
- Les modifications sont envoyées automatiquement ~1,5 s après la dernière action (indicateur ☁ en haut).
- Hors connexion, l'application continue de fonctionner ; l'envoi reprend au retour du réseau.
- Si l'arbre a été modifié entre-temps sur un autre appareil, l'application le signale (« Conflit ») et demande quelle version garder.
- Les médias sont rangés dans le bucket privé `media`, sous `<utilisateur>/<arbre>/medias/…`, et téléchargés à la demande sur un nouvel appareil.
- La déconnexion efface la copie locale de l'arbre (ordinateur partagé) ; il reste dans le compte.
- Tant qu'un arbre lié est ouvert, sa version en ligne est relue toutes les 20 s (et au retour sur l'onglet) :
  les modifications faites ailleurs s'affichent d'elles-mêmes s'il n'y a rien en attente d'envoi ici.

## Partage d'un arbre entre comptes

- Le propriétaire invite d'autres personnes par adresse e-mail (menu 📂 → « 👥 Partager… », ou 👥 dans « Mes arbres »).
  L'invitation vaut aussi pour une adresse qui n'a pas encore de compte : l'arbre apparaît à sa première connexion.
- Chaque personne invitée a un droit, que le propriétaire peut changer à tout moment :
  - **Peut modifier** : lit et modifie l'arbre et ses médias ;
  - **Peut proposer** (contributeur) : lit tout et prépare des modifications sur son appareil, puis les envoie avec le bouton « Proposer » ; elles n'entrent dans l'arbre qu'une fois validées ;
  - **Lecture seule** : lit tout, ne change rien ;
  - **Restreint** : lecture seule d'une copie sans les personnes vivantes, sans journal de recherche ni énigmes, et sans leurs documents.
- Ces droits sont appliqués par la base, pas seulement par l'écran. La copie restreinte (table `tree_copies`) est refaite par l'application
  du propriétaire ou d'une personne qui peut modifier, après chaque enregistrement ; l'arbre complet n'est jamais envoyé à un droit restreint.
- Les noms des vivants sont aussi masqués dans les notes (prénom et nom complets). Un surnom, un prénom seul ou un nom visible sur une image ne le sont pas : relire avant de partager.
- « Export » décoché masque les boutons d'export et d'impression ; ce n'est pas une protection, ce qui s'affiche peut toujours être copié.
- Propositions : le propriétaire et les personnes qui peuvent modifier voient « À valider » en haut de l'écran. Ils relisent chaque changement,
  en retiennent tout ou partie, et peuvent répondre. L'arbre avant acceptation reste dans l'historique de l'appareil qui valide.
  Un contributeur a au plus une proposition en attente par arbre : un nouvel envoi remplace la précédente. Ses documents attendent dans
  `<propriétaire>/<arbre>/propositions/<contributeur>/…`, lisibles seulement par lui et ceux qui valident.
- Seul le propriétaire invite, retire un accès ou supprime l'arbre. Une personne qui pouvait modifier garde sa copie locale après son départ ;
  pour les autres droits, l'arbre est retiré de l'appareil à la prochaine ouverture en ligne.
- Les médias restent rangés chez le propriétaire (`<propriétaire>/<arbre>/medias/…`), y compris ceux ajoutés par un membre.
- Deux personnes qui modifient l'arbre au même moment : la seconde à enregistrer voit le « Conflit » et choisit la version à garder.

### Lien public

- Dans « Partager… », le propriétaire crée une adresse `…/#/lien/<jeton>` (une par arbre). Qui l'ouvre voit l'arbre sans compte, en lecture seule,
  à partir de la même copie sans les personnes vivantes que le droit « Restreint ». L'arbre complet n'est jamais envoyé.
- Une photo ou un document présent sur la fiche d'une personne vivante n'est pas transmis. Les autres photos et les notes sont à relire avant de donner le lien.
- Les fichiers ne s'ouvrent qu'avec le jeton, envoyé dans l'en-tête `x-genea-link` et vérifié par la base (`link_opens`).
- Supprimer le lien ferme l'accès aussitôt ; l'arbre quitte les appareils des visiteurs à la prochaine ouverture en ligne. En créer un autre donne une nouvelle adresse.

**Mise à jour d'une base existante** : réexécuter tout le fichier [`supabase/schema.sql`](supabase/schema.sql) dans **SQL Editor**
(il peut être relancé sans risque). Les personnes déjà invitées gardent le droit de modifier. Tant que ce n'est pas fait, l'application
fonctionne comme avant, sans les droits que la base ne connaît pas encore.
