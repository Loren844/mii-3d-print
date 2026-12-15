# Mii vers impression 3D

Convertit un Mii exporté en `.glb` en fichier **STL imprimable**, directement dans le navigateur (rien n'est envoyé sur un serveur).

- Le visage (yeux, sourcils, bouche, trait du nez), qui n'est qu'une image transparente dans le `.glb`, est transformé en **relief**. Seuls les traits foncés sont en relief : le blanc des yeux et les dents restent à plat.
- Les textures en miroir (par exemple les lunettes, dont un seul verre est dessiné) sont prises en compte.
- Les facettes du modèle peuvent être **lissées** (subdivision de Loop, les angles vifs comme la frange restent nets).
- Les petits trous des pièces sont bouchés pour que le slicer accepte le fichier.

## Utilisation
Ouvre le site, dépose ton `.glb`, règle la hauteur, le lissage et le relief, puis clique sur **Télécharger le STL**.

## Fichiers
- `index.html` : la page complète (three.js, earcut et d3-contour chargés depuis jsDelivr).
- `core.js` : le même algorithme en module séparé, utilisable avec Node.
