# Mii vers impression 3D

Transforme un Mii exporté en `.glb` depuis [Mii Creator](https://mii.nxw.pw) en **figurine imprimable en 3D** (STL), directement dans le navigateur. Rien n'est envoyé sur un serveur.

## Fonctions
- **Visage en relief** : les traits foncés de la texture du visage (contours, iris, sourcils, moustache, lunettes) deviennent du volume. Le blanc des yeux et les dents restent à plat. Les textures en miroir (lunettes) sont gérées.
- **Lissage** des facettes (subdivision de Loop, les angles vifs comme la frange restent nets).
- **Plusieurs Mii** dans la même scène : chacun avec sa pose, ses réglages et sa place (gauche/droite, avant/arrière, rotation), sur un socle commun. Échelle commune pour garder les tailles relatives.
- **61 expressions** par Mii (sourire, colère, clins d'œil, amoureux, chat, chien…), redessinées à partir du code « Mii Studio data » par le serveur de rendu mii-unsecure.ariankordi.net (celui de Mii Creator en secours).
- **30 poses** (14 du corps Wii U, 16 du corps Miitomo) transférées sur le squelette du Mii, avec vignettes du Mii lui-même.
- **Réglages manuels** : tête (tourner, hocher, pencher), bras (lever, avant, coude), jambes (écarter, avant), buste.
- **Coller l'état** d'un « Custom Render » de Mii Creator pour reprendre sa pose et l'orientation de la tête.
- **Socles à thème** : simple (rond, ovale, carré arrondi, hexagonal), **trophée** (gradins, anneau, plaque avec le nom), **rocher** (bord irrégulier) ou **podium** (une marche par Mii, numéros en relief). Ajustés à la pose, avec le texte en relief sur le dessus ou sur une plaque devant (police M PLUS Rounded). Les pieds sont enfoncés de 0,6 mm pour une impression en une pièce.
- **Textures** du dessus (herbe, pavés, damier, parquet) et **décors** (sapin, ballon, banc, panneau avec texte), chacun avec sa propre couleur.

- **Multicolore** : export **3MF peint** (chaque triangle porte son numéro de filament, lu par Bambu Studio, OrcaSlicer et PrusaSlicer). Couleurs détectées automatiquement (peau, cheveux, haut, pantalon, traits du visage, socle, nom), regroupées selon le nombre de filaments (1 à 8), modifiables, avec un aperçu du résultat.
- **Formats d'impression** :
  - *Figurine entière* (une pièce).
  - *Pièces séparées* : tête, corps et socle à part, avec un tenon dans le cou et le logement correspondant dans la tête, plus une empreinte des pieds de 1 mm dans le socle pour coller. Chaque pièce est posée à plat et sort comme un objet séparé dans le slicer.
  - *Porte-clés* : la tête avec un anneau.
  - *Badge / magnet* : la tête coupée à plat au dos.
  - *Porte-clés 2D* : les Mii vus de face, en aplats de couleur sur une plaque avec un contour et un anneau (3,4 mm, sans support). Plusieurs Mii sont reliés par une bande au sol.
- **Aimants** : logements sous le socle ou au dos du badge, au diamètre et à l'épaisseur de tes aimants (+0,15 mm de jeu).
- **Traits fins** : alerte si un trait du visage est plus fin que 0,8 mm, et option « Épaissir les traits fins » (+0,2 à +0,6 mm).
- **Projets** : sauvegarde de toute la scène (Mii, poses, expressions, socle, couleurs) dans un fichier `.json` à rouvrir plus tard.
- **Déplacement à la souris** : active « Déplacer les Mii » au-dessus de l'aperçu, puis glisse un Mii pour le placer (Échap pour arrêter).

## Fichiers
- `index.html` : l'interface (three.js, earcut et d3-contour chargés depuis jsDelivr).
- `core.js` : fermeture des pièces, lissage, relief du visage, export STL.
- `pose.js` : transfert de pose et réglages manuels.
- `base.js` : socle et texte en relief.
- `parts.js` : découpe en pièces, porte-clés, badge, porte-clés 2D, aimants (opérations booléennes avec Manifold, couleurs suivies à travers les découpes).
- `threemf.js` : écriture du 3MF peint (`paint_color` et `slic3rpe:mmu_segmentation`).
- `poses.json` : rotations des os pour les 30 poses, relatives à la pose en T.
- `vendor/manifold/` : [Manifold](https://github.com/elalish/manifold) 4.0 (WebAssembly, licence Apache-2.0, voir `vendor/manifold/LICENSE`).

Non affilié à Nintendo. Poses issues des modèles de corps utilisés par Mii Creator.
