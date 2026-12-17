# Yaaden — Covoiturage en Guinée

**Yaaden** est une application mobile de covoiturage (style BlaBlaCar) pour la Guinée.
Un service de **Digifind** — transformation digitale & IA.

🌐 En ligne : https://yaaden.vercel.app

## Fonctionnalités

- **Recherche** : départ, arrivée, date, nombre de passagers — deux modes :
  - **Entre villes** : 11 villes guinéennes (Conakry, Kindia, Mamou, Labé, Kankan, Nzérékoré, Boké, Faranah, Siguiri, Coyah, Dubréka).
  - **En ville à Conakry** : communes et quartiers (Kaloum, Dixinn, Ratoma, Matam, Matoto, Kipé, Taouyah, Lambanyi, Cosa, Hamdallaye, Bambéto, Kaporo, Enco 5, Sangoyah, Nongo, Sonfonia, Kagbélen…), petits prix 20 000 – 60 000 GNF.
- Prix en GNF partout.
- **Résultats** : cartes trajets avec conducteur noté, prix, places restantes, heure de départ, options (climatisation, bagages, musique).
- **Publier un trajet** : formulaire complet, le trajet apparaît dans la liste.
- **Détail + réservation** : nombre de places, total, confirmation, contact du conducteur via WhatsApp.
- **Mes trajets** : réservations et trajets publiés, avec annulation.
- **Profil conducteur** : nom, téléphone WhatsApp, véhicule.
- **Paiement** : espèces ou Orange Money, directement entre passager et conducteur.
- **PWA installable** : manifest + service worker, fonctionne hors connexion après la première visite.

## Nouveautés (v7.4 — Lot 1 sécurité)

- **Jeton secret d'appareil** : chaque téléphone reçoit un secret généré par
  le serveur (stocké haché), exigé pour publier, réserver, annuler et
  signaler l'arrivée. Connaître l'identifiant d'un autre utilisateur ne
  suffit plus à agir à sa place. Migration douce : au premier lancement,
  l'appareil réclame son jeton et conserve son statut (vérification
  comprise) ; l'admin peut réinitialiser un jeton (DELETE /api/devices).
- **Téléphone du conducteur protégé** : la liste publique n'expose plus ni
  l'identifiant ni le téléphone du conducteur ; le téléphone n'apparaît
  qu'après réservation confirmée (ou pour le conducteur et l'admin).
- **Re-revue obligatoire** : changer de plaque (ou d'identité) après
  vérification repasse la demande en attente et bloque la publication.
- **Réservations fiables** : anti-doublon, limitation de débit, plafond de
  réservations actives, annulations idempotentes, places recalculées
  depuis les réservations avec contrôle anti-survente après écriture.
  Limite restante : sans transaction (Blob JSON), une fenêtre de course
  très étroite subsiste sur la dernière place ; la garantie complète
  viendra avec la vraie base de données (Lot 2).
- **Journal admin minimal** des décisions sensibles.

## Nouveautés (v7.1 — responsive)

- **L'appli prend tout l'écran** : la colonne de 520 px centrée est
  supprimée. Sur tablette et grand écran, les trajets s'affichent en grille
  (2 colonnes dès 640 px, 3 dès 1024 px, contenu plafonné à 1200 px), la
  barre de navigation et la feuille de détail s'élargissent. Sur téléphone,
  rien ne change (une seule colonne, pleine largeur).

## Nouveautés (v7 — backend partagé)

- **Trajets, réservations, alertes et vérifications partagés** : un trajet
  publié sur un téléphone est visible par tous les autres. Fonctions
  serverless Vercel (`api/`) + magasin Blob privé `yaaden-data` (un fichier
  JSON par trajet, réservation et demande de vérification), comme Seedee.
  - `GET/POST/DELETE /api/rides` — trajets actifs à venir, publication,
    annulation (conducteur) ou suppression (admin).
  - `GET/POST/DELETE /api/bookings` — réservations (places décrémentées puis
    rendues à l'annulation).
  - `GET/POST /api/trip-status` — signal d'arrivée (« j'arrive », « je suis
    arrivé ») visible par les passagers.
  - `GET/POST/DELETE /api/verifications` — demandes de vérification et
    décisions de l'équipe (code admin).
- **Publication réservée aux conducteurs vérifiés** : pas de publication sans
  identité vérifiée (pièce + selfie contrôlés sur WhatsApp sous 24 h).
  Les passagers cherchent et réservent librement.
- **Page admin privée** (`admin.html`, code à 6 chiffres, non référencée) :
  valider ou refuser les vérifications, supprimer un trajet.
- **Hors ligne** : sans connexion, l'appli continue avec la démo et les
  données locales ; un trajet publié hors ligne est partagé automatiquement
  dès que la connexion revient. Le service worker ne met jamais les API en
  cache (données toujours fraîches).
- **Trajets de démo étiquetés « Exemple »** pour les distinguer des vrais
  trajets. Actualisation automatique des données toutes les minutes.
- Limites connues (v1 du backend) : pas de comptes (identifiant par
  téléphone), pas de limitation de débit, réservations simultanées sur les
  dernières places non verrouillées (risque négligeable à ce volume).
  Piège Blob (corrigé) : `get()` lit par défaut une copie en cache du CDN —
  les lectures passent `useCache: false` et les écritures
  `cacheControlMaxAge: 0`, sinon une réécriture (vérification validée,
  trajet annulé) restait invisible.

## Nouveautés (v6 — tarifs bas, priorité ville, écran aéré)

- **Tarifs baissés** : en ville à Conakry, 10 000 – 25 000 GNF par place
  (référence : le taxi en commun coûte environ 15 000 GNF). Entre villes,
  baisse modérée aussi (Conakry → Kindia dès 120 000 GNF). La valeur ajoutée
  affichée n'est plus le prix mais l'attente : même prix que le taxi en
  commun, sans la longue attente au bord de la route.
- **Priorité aux trajets en ville** : l'application s'ouvre sur « En ville ·
  Conakry » (recherche et publication), le hero parle de l'attente
  (« Une voiture près de vous, sans longue attente »).
- **Écran aéré** : bandeau défilant, section « Comment ça marche ? » et
  bandeau d'infos retirés de l'accueil ; « Pourquoi Yaaden ? » devient une
  simple ligne de 3 points sans carte ni titre ; 2 chiffres clés au lieu de 3.

## Nouveautés (v5 — proximité, arrivée, confiance)

- **« Voitures près de moi »** : le bouton de l'accueil demande la position du
  téléphone (géolocalisation du navigateur) et montre les départs proches
  (10 km en ville, 50 km entre villes), triés par distance, avec un badge
  « Départ à 1,2 km » sur chaque carte et un bandeau « X voitures près de
  vous ». La position n'est jamais enregistrée. Coordonnées approximatives des
  villes et quartiers dans `PLACE_COORDS` (app.js).
- **Alerte d'arrivée** : sur un trajet publié, le conducteur touche « J'arrive »
  puis « Je suis arrivé » ; le passager le voit dans « Mes trajets » et sur la
  fiche du trajet, et le conducteur peut prévenir ses passagers sur WhatsApp
  (message pré-rempli). Dans cette version sans serveur, le signal est stocké
  sur le téléphone (localStorage) : le suivi en temps réel entre deux
  téléphones demandera un serveur plus tard.
- **Vérification conducteurs** : badge « Vérifié » (pièce d'identité + permis
  contrôlés) sur les cartes et la fiche, filtre « Conducteurs vérifiés » dans
  la recherche, plaque d'immatriculation affichée. Dans le profil, le
  conducteur envoie sa plaque, la photo de sa pièce d'identité et un selfie
  (réduits et gardés sur le téléphone) puis les transmet à l'équipe Yaaden sur
  WhatsApp pour contrôle sous 24 h — pas de vérification automatique sans
  serveur.

## Nouveautés (v4 — « Nuit Conakry »)

- **Thème sombre choisi par Shahid** (après le retour « trop d'écriture, je n'aime
  pas les couleurs » sur la v3) : fond bleu nuit profond (#0B1F33), cartes
  bleu nuit relevé, texte blanc, une seule touche menthe (#3DDC97). Les couleurs
  chaudes (crème, orange, jaune soleil) sont parties ; les autocollants blancs
  ressortent sur le fond nuit. La photo de Conakry reste dans le hero, sous un
  voile nuit plus appuyé.
- **Texte allégé partout** : titre réduit à « Trouvez votre place. », paragraphes
  d'explication supprimés (étapes, « Pourquoi Yaaden ? », bandeaux), message
  d'accueil de Yaa raccourci.

## Nouveautés (v3 — « Ticket tropical »)

- **Identité visuelle qui sort du lot** : fond crème chaud, polices arrondies
  (Fredoka + Nunito), cartes façon autocollant (bordure encre + ombre franche),
  cartes trajets en **ticket perforé** avec encoches latérales, badges autocollants
  inclinés, navigation basse en pilule flottante avec bouton Publier surélevé.
- **Vraie photo de Conakry** dans le hero (rond-point avec taxis jaunes, Financial
  Afrik) sous un voile bleu Digifind — avec dégradé de secours si la photo ne charge
  pas. La photo est à remplacer par une photo maison pour la version finale.
- **Bandeau défilant** des prix des trajets populaires, et carrousel de cartes
  dégradées pour les trajets populaires.

## Nouveautés (v2)

- **Design refondu** : hero qui parle du vrai problème (attente aux heures de pointe),
  bandeau « Heures de pointe », chiffres clés, section « Comment ça marche ? » en 3 étapes,
  encadré « Pourquoi Yaaden ? », appel aux conducteurs, visuel d'itinéraire sur chaque carte trajet.
- **Yaa, l'assistante Yaaden** : avatar flottant d'aide en bas à droite, réponses
  instantanées aux questions fréquentes (réservation, paiement, publication, trajets en
  ville…) et bouton « Parler à une personne sur WhatsApp » (+224 620 68 56 45).
- **Paiement** : espèces ou Orange Money, directement entre passager et conducteur.

## Technique

- 100 % statique pour l'interface (HTML / CSS / JS, aucune étape de build) +
  fonctions serverless Vercel (`api/`, Node + `@vercel/blob`) et magasin Blob
  privé `yaaden-data` pour les données partagées ; `package.json` à la racine
  déclare la dépendance.
- Données de démo réalistes + `localStorage` (trajets publiés, réservations, profil, historique du chat Yaa) ; identifiant stable par téléphone (`yaaden_device_id_v1`) sans compte.
- Déployé sur Vercel (équipe Digifind) par envoi direct des fichiers ; le projet Vercel
  n'est pas encore relié au dépôt GitHub, donc un push ne redéploie pas tout seul — le
  déploiement se relance à la main après chaque push.

## Et après ?

- Emballage **Capacitor** pour publier sur Android (Google Play), puis iOS (App Store).
  La PWA est déjà installable : le lien https://yaaden.vercel.app partagé dans WhatsApp
  suffit pour les premiers essais à Conakry, sans passer par les stores.
- Backend (comptes, réservations partagées, notifications) quand les premiers utilisateurs seront là.

## v7.2 — sécurité et préparation stores (5 déc. 2026)

- API durcie : comparaison du code admin à temps constant, frein anti-force-brute
  (5 échecs en 10 min → 429), corps de requête plafonnés à 32 Ko (413),
  validation des numéros de téléphone et des plaques, dates/heures réelles
  vérifiées, identifiants contrôlés avant tout accès au magasin (anti « ../ »),
  réponses API en `no-store` + `nosniff`.
- En-têtes de sécurité web (`vercel.json`) : CSP, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy` (géolocalisation locale uniquement),
  page admin en `noindex`.
- Page de confidentialité publique : `privacy.html` (lien dans le pied de page),
  requise par Google Play et l'App Store.

## Nouveautés (v7.5 — Lot 2 comptes et vérification renforcée)

- **Comptes téléphone + OTP** (`api/accounts.js`) : code 6 chiffres
  (empreinte seule stockée, 10 min, 5 essais, débit limité), session
  90 jours, appareil lié au compte (réservations et statut conducteur
  suivent la personne). Fournisseur SMS à brancher par variables
  d'environnement (`OTP_PROVIDER=twilio|africastalking` + clés) ;
  **sans fournisseur, l'API répond 503 « Vérification par SMS bientôt
  disponible »** et aucun compte vérifié n'est créé. `OTP_TEST_MODE=1`
  est réservé aux tests locaux (code renvoyé dans `test_code`).
- **Passager vérifié** : réservation avec session vérifiée marquée
  `passenger_verified` (visible du conducteur) ; sans compte, la
  réservation reste possible.
- **Profil conducteur complet** : permis, véhicule structuré, expirations
  carte grise/assurance ; approbation admin par document ; document
  expiré = publication bloquée (`document_expired`), alertes à 30 jours ;
  numéro de permis jamais public.
- **Signalement et blocage** (`api/reports.js`) : signalements lus par
  l'admin uniquement ; blocage par clé conducteur non réversible
  (`driver_key`), trajets masqués côté API et client.
- **Notes et avis** (`api/ratings.js`) : après trajet terminé, un avis
  par réservation, moyenne exposée sur les trajets, avis publics sans
  téléphone ni identifiant passager.
- **Base Postgres prête à brancher** (`db/`) : schéma complet, migration
  idempotente depuis le Blob, étapes d'activation dans `db/README.md`.
  Non activée : les API lisent toujours le Blob.

## Nouveautés (v7.8 — Lot 4 UX et notifications)

- **Centre de notifications + Web Push VAPID** (`api/notifications.js`,
  `api/_notify.js`) : réservation confirmée/annulée, conducteur en
  approche/arrivé, nouveau message, document expirant sous 30 jours,
  paiement déclaré/confirmé/contesté. Abonnement push uniquement sur
  action explicite, désabonnement propre, abonnements expirés (404/410)
  nettoyés. Clés VAPID en variables d'environnement Vercel
  (`VAPID_PUBLIC_KEY` exposable, `VAPID_PRIVATE_KEY` serveur uniquement,
  `VAPID_SUBJECT`) ; sans elles, le centre fonctionne et le push est
  « non configuré ». iOS : push seulement si la PWA est installée sur
  l'écran d'accueil (16.4+) — dit dans l'interface.
- **Messagerie intégrée** (`api/messages.js`) : un fil par réservation
  confirmée, conducteur ↔ passager, historique conservé, lecture seule
  après annulation, blocage respecté, 1000 caractères et 10 messages/min
  maximum, signalement depuis le fil ; l'admin ne lit un fil que si un
  signalement lié existe. Aucun téléphone dans les messages système.
- **Paiement espèces déclaré** (`api/bookings.js?action=payment`) :
  non effectué → déclaré par le passager → confirmé par le conducteur,
  ou contesté ; prix par place, places et total affichés. **Yaaden
  n'encaisse pas l'argent** ; structure prête pour un futur paiement
  mobile, non activé.
- **CGU** (`cgu.html`) + `privacy.html` mise à jour (push, messages,
  paiements déclarés), liens dans l'application et les pieds de page.
- **Favoris** (itinéraires, sur le téléphone) et **historique complet**
  (réservations confirmées + annulées, trajets publiés terminés/annulés).
- Stockage : tables Postgres `notifications`, `push_subscriptions`,
  `messages` + colonnes paiement sur `bookings` (mêmes objets JSON,
  repli Blob inchangé).

## Nouveautés (v7.9 — Lot 5 admin, assurance, livrables)

- **Administration complète** (`api/admin.js`, `admin.html`) : comptes admin
  séparés (mot de passe haché scrypt, sessions 12 h), rôles super-admin /
  modérateur / support lecture seule avec données masquées. Le code admin
  historique (`ADMIN_CODE`) reste un secours super-admin documenté, pour créer
  le premier compte puis ne plus servir au quotidien. Vue d'ensemble avec
  statistiques réelles, utilisateurs/appareils, conducteurs/documents,
  trajets, réservations, signalements avec statuts et notes, blocages
  plateforme motivés (publication/réservation refusées), paramètres
  (corridors, limite de réservations actives appliquée), journal d'audit
  complet (qui/quoi/quand/avant/après), exports CSV et sauvegarde JSON
  réservés au super-admin et journalisés.
- **Module assurance honnête** : assureur, numéro de police et expiration
  déclarés par le conducteur, document contrôlé par l'admin, alertes et
  blocage si expirée, état documentaire affiché aux passagers avec le texte
  explicite qu'Yaaden ne fournit aucune assurance et ne promet aucune
  couverture. Numéro de police jamais public.
- **Sécurité** : en-têtes HSTS/COOP ajoutés, page admin retirée du cache du
  service worker, restauration de sauvegarde testée en simulation
  (`db/restore-backup.js`, `--apply` explicite pour écrire).
- Livrables de mission dans le dossier du goal : rapport final 13 phases,
  architecture/modèle de données, rapport de tests, guide admin, dossier
  assureur, recherche réglementaire guinéenne sourcée (pas un avis juridique).
