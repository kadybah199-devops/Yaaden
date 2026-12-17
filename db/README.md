# Yaaden — base de données Postgres Neon (ACTIVÉE le 16 décembre 2026)

État actuel : **Postgres Neon est la source de vérité** (plan Free,
Francfort). Bascule faite le 16 décembre 2026 : schéma appliqué,
données Blob migrées (2 appareils, 1 vérification, 0 échec, idempotent),
réservation transactionnelle avec verrou de ligne prouvée en concurrence
sur Neon (une seule réservation passe pour la dernière place).
Interrupteur : variable Vercel `DATA_BACKEND=postgres` ; retour arrière
= `DATA_BACKEND=blob` + redéploiement (le Blob `yaaden-data` est intact,
mais ne contient plus les écritures postérieures à la bascule).
La couche de stockage est dans `api/_pg.js` (mêmes objets JSON, colonne
`data` JSONB + colonnes typées contraignantes).

- `schema.sql` — schéma complet (comptes, appareils, sessions, OTP,
  profils conducteurs, documents, véhicules, trajets, réservations avec
  unicité anti-doublon, signalements, blocages, avis, journal d'audit)
  + transaction de réservation garantissant la dernière place.
- `migrate-from-blob.js` — copie idempotente Blob → Postgres.

## Quand migrer ?

Dès qu'un de ces signaux apparaît (audit Phase 1) : ~50 conducteurs actifs,
réservations quotidiennes régulières, lancement publicitaire payant, ou
besoin de la garantie « dernière place vendue une seule fois ».

## Étapes exactes d'activation (pour Shahid)

1. **Créer une base Postgres gratuite** (au choix, vérifier les conditions
   du moment avant de s'engager) : Neon, Supabase ou Vercel Postgres.
   Récupérer l'URL de connexion `postgres://…` (avec SSL).
2. **Poser les variables d'environnement** sur le projet Vercel `yaaden`
   (Settings → Environment Variables), sans les écrire dans le code :
   - `DATABASE_URL` = l'URL de connexion ;
   - garder `BLOB_READ_WRITE_TOKEN` (source de la migration, puis secours).
3. **Appliquer le schéma** depuis un poste avec `psql` :
   `psql "$DATABASE_URL" -f db/schema.sql`
4. **Tester la migration à blanc** (aucune écriture) :
   `BLOB_READ_WRITE_TOKEN=… node db/migrate-from-blob.js --dry-run`
   Vérifier les compteurs (trajets, réservations, vérifications…).
5. **Installer le driver et migrer** :
   `npm i pg` puis
   `BLOB_READ_WRITE_TOKEN=… DATABASE_URL=… node db/migrate-from-blob.js`
   Le script est idempotent (`ON CONFLICT DO NOTHING`) : on peut le
   relancer sans doublons. Comparer les compteurs insérés/lus.
6. **Basculer les API** (lot de code séparé, à faire avec Idris) :
   réécrire `api/_lib.js` pour lire/écrire Postgres au lieu du Blob,
   en gardant les mêmes réponses JSON ; utiliser la transaction de
   réservation documentée dans `schema.sql`. Tester en local (suite
   `yaaden-test`) avant tout déploiement.
7. **Fenêtre de bascule** : déployer hors heures de pointe, relancer la
   migration une dernière fois juste avant (rattrape les objets créés
   entre-temps), vérifier trajets/réservations en ligne, garder le Blob
   en lecture seule quelques semaines comme sauvegarde.

## Limites honnêtes

- Le schéma et le script sont prêts et testés en dry-run local, mais
  **jamais exécutés contre une vraie base** : la première migration réelle
  doit être vérifiée compteur par compteur.
- La bascule des API (étape 6) n'est **pas** faite : tant qu'elle ne l'est
  pas, poser `DATABASE_URL` ne change rien au comportement de l'application.
- Les sessions et codes OTP en cours ne sont pas critiques à migrer
  (les utilisateurs se reconnecteront) ; le script les copie quand même.
- Une base gratuite a des limites (stockage, connexions, mise en veille) :
  vérifier qu'elles conviennent au volume réel avant le lancement payant.
- Penser sauvegarde/restauration de la base dès l'activation (export
  régulier), ce que le Blob actuel ne documente pas non plus.
