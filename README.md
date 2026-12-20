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

## Fichiers
- `index.html` : l'interface (three.js, earcut et d3-contour chargés depuis jsDelivr).
- `core.js` : fermeture des pièces, lissage, relief du visage, export STL.
- `pose.js` : transfert de pose et réglages manuels.
- `base.js` : socle et texte en relief.
- `threemf.js` : écriture du 3MF peint (`paint_color` et `slic3rpe:mmu_segmentation`).
- `poses.json` : rotations des os pour les 30 poses, relatives à la pose en T.

Non affilié à Nintendo. Poses issues des modèles de corps utilisés par Mii Creator.
