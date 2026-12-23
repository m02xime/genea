# Généa — explorateur GEDCOM

Application web pour parcourir et modifier un arbre GEDCOM exporté depuis Filae ou tout autre logiciel de généalogie.
Elle fonctionne entièrement dans le navigateur ; un compte (optionnel, via Supabase) permet de retrouver ses arbres et médias sur tous ses appareils.

Mise en ligne (Supabase, GitHub, Vercel) : voir [DEPLOIEMENT.md](DEPLOIEMENT.md).

## Lancer

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # génère dist/, servable depuis n'importe quel sous-dossier (chemins relatifs)
```

Un arbre d'exemple fictif, avec ses photos dessinées pour lui, est fourni dans `public/exemple.ged` et `public/exemple/` (bouton « Essayer avec un exemple »).

## Fonctionnalités

- **Plusieurs arbres** : bibliothèque locale (IndexedDB), chacun avec ses médias, son historique et sa dernière personne consultée ;
  sélecteur d'arbre dans la barre du haut, page « Mes arbres » réunissant les arbres de l'appareil et ceux du compte.
  Ajout depuis un `.ged` / `.zip` / `.gdz` ou à partir de zéro ; le dernier arbre ouvert est rouvert automatiquement.
- Mise à jour depuis une nouvelle version du fichier (menu ⋯, bouton de l'accueil ou dépôt du `.ged` / `.zip` / `.gdz` sur l'app) :
  comparatif des personnes ajoutées / disparues, l'arbre garde son lien avec le compte en ligne, annulable avec `Ctrl+Z`.
- Encodages : UTF-8, UTF-16, ANSI/Windows-1252, ANSEL (détection automatique, y compris les fichiers mal étiquetés).
- **GEDCOM 5.5 / 5.5.1 et GEDCOM 7.0** (version lue dans l'en-tête) : en 7.0, médias en enregistrements partagés (`OBJE` à plusieurs fichiers,
  type MIME, `MEDI` normalisé, recadrage `CROP`, chemins encodés façon URL), citations complètes (extraits, date de l'acte, rôle, fiabilité,
  notes et documents joints), dépôts d'archives (`REPO`, cotes), notes partagées (`SNOTE`) et notes HTML, pointeurs `@VOID@`,
  dates sans échappement (`FRENCH_R`, `JULIAN`, `BCE`, `DATE` + `PHRASE`), archives GEDZIP (`.gdz`).
  Le fichier est réécrit dans sa version d'origine (pas de `CONC` ni de `CHAR` en 7.0, médias ajoutés en enregistrements `OBJE`).
- Dates en français : qualificatifs (vers, avant, entre…), calendrier julien, calendrier républicain avec conversion grégorienne.
- Fiche individuelle : parents, fratrie, unions et enfants, chronologie avec âges et événements des proches, notes, sources, médias, données GEDCOM brutes.
- Favoris : étoile sur la fiche ou dans la liste des personnes ; les favoris sont épinglés en tête de la liste (y compris quand on filtre).
  Mémorisés pour chaque arbre dans ce navigateur et, si l'arbre est synchronisé, dans le compte (les mêmes sur tous
  les appareils, et personnels même pour un arbre partagé) ; ils ne sont pas écrits dans le fichier GEDCOM.
- Ascendance sur un **plan** que l'on déplace et zoome (glisser, molette, deux doigts, clavier, mini-carte), numéros Sosa, une couleur par
  grand-parent, clic pour le résumé d'un ancêtre, double clic pour recentrer, ajout d'un parent manquant, fratrie et belle-famille (
  « ↑ Parent » / « ↓ Une génération en avant » qui redescend par le chemin emprunté, touches `↑` `↓` ;
  le Sosa 1 se choisit sur la fiche (« Définir comme Sosa 1 », enregistré dans l'en-tête sous `_ROOT`) ;
  à défaut, balise `_ROOT` ou `_SOSA 1` du fichier, sinon première personne du fichier : « ⤓ Sosa 1 » ou `Début` pour y revenir, et numéro Sosa
  de la personne centrale par rapport à elle).
- L'ascendance se présente aussi en **roue** (jusqu'à 10 générations sur le même plan, pères à gauche, mères à droite, une couleur par grand-parent)
  et en **liste** par numéro Sosa, faite pour être imprimée.
- Index des patronymes, des lieux et des sources (fiche de source avec auteur, dépôt d'archives, cote et documents joints) ; tableau de bord.
- **Vue famille** : ancêtres proches, fratrie, conjoints, enfants et petits-enfants sur un même plan, de haut en bas (de 0 à 4 générations de chaque côté).
- **Descendance** sur un plan (même canevas que l'ascendance) ou en liste dépliable, avec numéros d'Aboville.
- **Frise des vies** : une barre par personne devant les grands événements ; un clic montre qui elle a pu connaître et ce qu'elle a traversé.
  Les dates imprécises ou inconnues sont encadrées d'après la famille et dessinées en pâle.
- **Album** : toutes les photos et tous les actes de l'arbre, filtrés par type, époque ou personne.
- **Livre de famille** : couverture, préface, arbre, notices des ancêtres, photos et index, à imprimer ou à enregistrer en PDF depuis le navigateur.
- **Qui est sur la photo ?** : dans la visionneuse, on entoure un visage et on dit qui c'est ; la photo rejoint la fiche de chaque personne
  (`OBJE` avec recadrage `CROP`, ou `_CROP` en 5.5.1, et `_FACE`).
- **Récit de vie** : premier jet rédigé d'après les dates, les métiers et les événements, à relire ; gardé en note de la fiche
  (première ligne « Récit de vie ») et repris dans le Livre de famille.
- **Fiche d'un patronyme** : carte, siècles, porteur le plus ancien, prénoms, métiers, et orthographes voisines présentes dans l'arbre.
- **Hors connexion** : après une première visite, l'application s'ouvre sans réseau (`sw.js`, écrit à la compilation par `vite.config.ts`).
- **Statistiques** par thème (âges, familles, noms, lieux, calendrier, recherche), filtrées par lignée, sexe et siècle, avec comparaison
  de deux sélections. L'effectif est toujours affiché, et un clic sur une barre montre les personnes comptées.
- **Lien de parenté** entre deux personnes : nom du lien (cousin germain, grand-oncle…), ancêtres communs, chemin de chaque côté,
  autres liens par le sang (implexe) ou, à défaut, chemin par alliance. Le lien avec le Sosa 1 est rappelé sous le nom sur chaque fiche.
- **Vérifier l'arbre** : dates incohérentes, âges surprenants, doublons probables, liens à revoir (une alerte peut être déclarée exacte).
  Deux fiches en double se **fusionnent** en choisissant la bonne valeur champ par champ (aussi depuis la fiche).
- **Saisir un acte** en une fois : naissance, mariage ou décès, parents cités (vivants ou décédés ce jour-là), témoins, parrain et marraine,
  source et image de l'acte affichée à côté du formulaire. Si l'acte contredit l'arbre, on choisit ; l'autre version est gardée en note.
- **Recensements** : saisie d'un foyer entier (membres, âges, métiers, adresse) en une fois, et années où chaque foyer reste à trouver.
- **Questions à la famille** : ce qui manque sur les proches d'une personne, à imprimer avec des lignes de réponse, à copier ou à envoyer.
- **Sites en ligne** : les actes à chercher rangés par site d'archives puis par commune, pour un arbre ou tous ceux du navigateur (CSV, impression).
- **Énigmes** : une question, des hypothèses, les indices pour et contre, les témoins qui reviennent dans la famille proche.
  Rangées dans l'arbre (`_ENIG`) comme le journal, et retirées de l'export sans les vivants.
- Un lieu introuvable ou mal situé se **place à la main** sur la carte (`PLAC` > `MAP`).
- **Recherche en archives** : prochains actes à trouver pour remonter chaque branche, actes manquants par commune, période ou patronyme,
  tableau des lacunes (export CSV) et journal des registres lus, enregistré dans le GEDCOM (`_RECH`).
- **Périodes probables** : une naissance, un mariage ou un décès sans date est encadré d'après les dates de la famille, avec les indices utilisés.
- Recherche tolérante aux variantes d'orthographe (« dupond » trouve « Dupont ») de personnes, de noms, de lieux et d'actions, avec les dernières personnes consultées.
- Carte du monde des lieux (Leaflet), filtrable par naissances / mariages / décès, et par lignée : tout l'arbre,
  ascendants directs du Sosa 1, côté paternel ou côté maternel ; « Recadrer » ajuste le zoom sur les lieux affichés. Les coordonnées du fichier (`MAP LATI/LONG`) sont utilisées si présentes ;
  sinon, sur demande, les lieux sont localisés via geo.api.gouv.fr (communes françaises, grâce au code INSEE ou postal) puis Nominatim/OpenStreetMap.
  Seuls les noms de lieux sont envoyés, et les résultats sont mémorisés dans le navigateur.
  Déplacements des ancêtres du Sosa 1, génération par génération, et parcours d'une personne (depuis sa fiche).
- **Historique** (menu ⋯) : modifications de la séance, et 20 dernières versions de l'arbre gardées dans le navigateur, restaurables.
- **Export sans les personnes vivantes** (menu ⋯) : noms, dates, lieux, notes et sources des vivants présumés sont retirés.
- **Édition façon Filae** : identité, événements (date guidée : précision le / vers / avant / après / entre / de…à, jour, mois, année,
  calendrier grégorien, républicain ou julien avec convertisseur républicain ⇄ grégorien ; saisie libre en français toujours possible),
  ajout de père / mère / conjoint / enfant / frère ou sœur (nouvelle personne ou personne existante), détachement, suppression,
  notes, sources (création, citation avec page et transcription), nouvel arbre à partir de zéro.
  Annuler / rétablir (`Ctrl+Z` / `Ctrl+Y`), sauvegarde automatique dans le navigateur, export `.ged` (`Ctrl+S`) réimportable dans Filae.
  Les balises non gérées par l'interface sont conservées telles quelles à l'export.
- **Médias** : photos, scans d'actes et PDF par glisser-déposer sur la fiche (ou par URL), photo principale affichée en portrait,
  documents rattachés à chaque événement (scan d'acte, photo, PDF) avec type de document (acte de naissance, recensement, fiche matricule…,
  proposé selon l'événement, écrit en `FORM > MEDI`), visionneuse plein écran (`←` `→`) où l'image s'affiche entière puis s'agrandit sur place : molette, pincement, double-clic pour la taille réelle, glisser pour se déplacer, `+` `−` `0`. Les fichiers sont stockés dans le navigateur (IndexedDB) et référencés dans le GEDCOM (`OBJE` / `FILE medias/…`).
  Import et export d'une archive `.zip` (arbre + médias ; `.gdz` pour un arbre GEDCOM 7) ; l'export `.ged` seul reste disponible pour Filae.
  Un fichier joint n'est jamais ouvert comme une page active dans l'application : un SVG est affiché en image,
  une page web enregistrée ou un format inconnu est proposé en téléchargement (seuls images, PDF, texte, son et vidéo s'ouvrent dans un onglet).
- **Compte en ligne (optionnel)** : connexion par lien magique (e-mail, sans mot de passe), « Mes arbres », synchronisation automatique
  de l'arbre et des médias, détection des modifications faites sur un autre appareil. Sans configuration Supabase, l'application reste en mode local.
- **Lien public** : le propriétaire peut montrer un arbre du compte sans que ses proches aient à s'inscrire, en lecture seule et sans les personnes vivantes.
- Liste latérale virtualisée et filtrable (fluide sur de gros arbres), ouverte en tiroir (☰) sur téléphone ; thème clair/sombre ; impression de chaque page.

## Raccourcis clavier

| Touche | Action |
| --- | --- |
| `/` ou `Ctrl+K` | Recherche rapide (`Alt+↵` ouvre l'arbre) |
| `L` | Filtrer la liste de gauche (`↑` `↓` `↵`) |
| `F` / `V` / `A` / `D` | Fiche / Famille / Ascendance / Descendance |
| `P` / `M` | Aller au père / à la mère |
| `H` | Accueil |
| `E` | Modifier l'identité (fiche) |
| `N` | Nouvelle personne |
| `Ctrl+Z` / `Ctrl+Y` | Annuler / rétablir |
| `Ctrl+S` | Exporter le `.ged` |
| `Ctrl+↵` | Valider la fenêtre ouverte |
| `?` | Aide |

## Structure

- `src/gedcom/` — décodage, parseur, dates, modèle, opérations d'édition (indépendants de React)
- `src/editor.tsx` — historique, sauvegarde automatique, export
- `src/cloud/` — compte, arbres en ligne et synchronisation (Supabase) ; schéma SQL dans `supabase/schema.sql`
- `src/components/` — vues
- `src/router.ts` — routage par hash (`#/fiche/I12`), le bouton « précédent » fonctionne
