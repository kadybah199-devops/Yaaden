# Illustrations Yaaden — variante D

Illustrations plates chaleureuses dessinées en SVG (code, aucune génération externe, aucun hotlink).
Palette D : sable `#FAF3E7`, cartes blanches, brun nuit `#2B2118`, vert profond `#14532D`,
terre cuite `#B44A1F`, doré `#8A5A00` / `#F7E8C8`, nuit `#0B1F33`, bleu nuit `#0B2A4A`,
menthe `#3DDC97` / `#0A7C5C`, bordures `#EBDCC3`.
Aucun texte dans les images, aucune copie de marque, aucune fausse photo.
Chaque SVG porte un `<title>` et une `<desc>` internes ; le texte alternatif ci-dessous
est celui à mettre dans l'attribut `alt` lors de l'intégration (ou `alt=""` si l'image
est purement décorative à côté d'un titre qui dit déjà la même chose).

| Fichier | Taille | viewBox | Écran d'usage | Texte alternatif proposé |
|---|---|---|---|---|
| `hero-conakry-nuit.svg` | 27,8 Ko | 1200×640 | Accueil — hero principal | Presqu'île de Conakry la nuit : lune, mer, immeubles éclairés, itinéraire pointillé menthe, voiture et voyageurs sous les palmiers |
| `espace-conakry.svg` | 25,0 Ko | 800×520 | Accueil — carte « Conakry » / trajets intra-Conakry | Rue animée de Conakry le jour : immeubles, marché, rond-point fleuri, taxis et piétons |
| `espace-interieur.svg` | 16,0 Ko | 800×520 | Accueil — carte « Intérieur » / trajets interurbains | Route sinueuse vers l'intérieur : collines vertes, village et voiture en route vers Kindia |
| `corridor-1.svg` | 10,9 Ko | 800×420 | Cartes corridors populaires (ex. Kipé → Kaloum, corniche) | Trajet urbain le long de la corniche : immeubles, palmiers et voiture suivant l'itinéraire pointillé |
| `corridor-2.svg` | 11,0 Ko | 800×420 | Cartes corridors populaires (ex. Bambéto → Matoto, quartiers) | Trajet dans un quartier de Conakry : maisons colorées, marché et voiture en chemin |
| `corridor-3.svg` | 11,0 Ko | 800×420 | Cartes corridors populaires (ex. Conakry → Kindia, départ) | Trajet urbain au crépuscule : ciel doré, lumières allumées et voiture vers sa destination |
| `publier.svg` | 10,1 Ko | 800×520 | Écran « Publier un trajet » (conducteur) | Conducteur fier près de sa voiture, places libres signalées, prêt à publier son trajet |
| `reservation-confirmee.svg` | 10,5 Ko | 800×520 | Confirmation de réservation / billet | Passagère tenant son billet avec code, accueillie par le conducteur, grande coche de confirmation |
| `suivi-gps.svg` | 9,4 Ko | 800×520 | Suivi du trajet / point de rendez-vous | Carte stylisée : voiture en approche le long de l'itinéraire, point de rendez-vous et passagère qui attend |
| `profil-conducteur.svg` | 9,4 Ko | 640×640 | Profil conducteur vérifié (avatar illustré par défaut) | Portrait illustré d'un conducteur vérifié, badge bouclier vert et étoiles de confiance |
| `etat-vide.svg` | 10,2 Ko | 800×520 | État vide — aucun trajet trouvé | Route calme et loupe : aucun trajet ne correspond pour le moment |
| `hors-ligne.svg` | 12,3 Ko | 800×520 | État hors ligne / connexion perdue | Téléphone sans connexion sous les nuages, voyageurs qui patientent calmement |
| `securite-sos.svg` | 8,4 Ko | 800×520 | Sécurité / SOS / partage de trajet avec un proche | Bouclier rassurant avec un cœur, proche prévenu par téléphone et position partagée |
| `paiement-especes.svg` | 12,1 Ko | 800×520 | Paiement en espèces à l'arrivée / aide tarifs | Passagère remettant honnêtement le paiement en espèces au conducteur à l'arrivée |

## Notes d'intégration

- Servir en `<img src="assets/….svg" alt="…" loading="lazy">` (hero : `loading="eager"`),
  avec `width`/`height` ou un `aspect-ratio` CSS pour éviter les sauts de mise en page :
  hero 1200/640, scènes 800/520, corridors 800/420, profil 640/640.
- Les fonds des scènes sont pleins (sable, nuit, ciel) : les poser en cartes arrondies
  ou en pleine largeur, pas en détourage sur fond blanc.
- `profil-conducteur.svg` est un avatar illustré générique : ne pas le présenter comme
  la photo d'un conducteur réel ; l'utiliser comme visuel d'exemple ou avatar par défaut.
- `securite-sos.svg` illustre le principe (proche prévenu, position partagée) ; il ne
  promet aucun service d'urgence — garder le texte d'accompagnement honnête.
- Fichiers préexistants non touchés : `icon.svg`, `digifind-logo.svg`.

## Vérification

- XML valide pour les 14 fichiers (parseur `xml.etree.ElementTree`), aucun élément `<text>`.
- Rendu vérifié en PNG (CairoSVG, planche contact) : scènes lisibles, personnages et
  voitures nets, palette conforme.
- Poids total ≈ 184 Ko pour les 14 visuels ; le plus lourd (hero) fait 27,8 Ko.
