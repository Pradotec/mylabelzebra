<div align="center">

<img src="docs/images/banniere.png" alt="MyLabelZebra : créez vos étiquettes, imprimez-les en un clic" width="100%">

[![Version](https://img.shields.io/github/v/release/Pradotec/mylabelzebra?label=version&color=ff5a36&style=flat-square)](https://github.com/Pradotec/mylabelzebra/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/Pradotec/mylabelzebra/ci.yml?branch=main&label=tests&style=flat-square)](https://github.com/Pradotec/mylabelzebra/actions/workflows/ci.yml)
[![Plateformes](https://img.shields.io/badge/macOS%20·%20Windows%20·%20Web-16213e?style=flat-square)](#installation)
[![Licence](https://img.shields.io/badge/licence-source%20disponible-8a93ab?style=flat-square)](#licence)

**L’éditeur d’étiquettes pour imprimantes thermiques et de bureau.**<br>
Sans compte et sans serveur : vos étiquettes et vos données restent sur votre ordinateur.

### [⬇ Télécharger pour macOS ou Windows](https://github.com/Pradotec/mylabelzebra/releases/latest)

[Installation](#installation) · [Prise en main](#prise-en-main) · [Imprimantes](#imprimantes) · [Fonctionnalités](#fonctionnalités) · [Documentation](#documentation) · [English](#english)

</div>

---

## En bref

<table>
<tr>
<td width="33%" valign="top">

**Dessinez**

Textes, 20 types de codes-barres, QR codes, images, formes et tableaux. 16 modèles pour démarrer.

</td>
<td width="33%" valign="top">

**Fusionnez**

Un fichier Excel ou CSV, une ligne par étiquette. Prix, dates et numéros se calculent tout seuls.

</td>
<td width="33%" valign="top">

**Imprimez**

Un clic ou Ctrl+P vers l’imprimante par défaut. Le langage de l’imprimante est détecté.

</td>
</tr>
</table>

## Aperçu

| Modèles prêts à l’emploi | Données Excel et CSV |
| :---: | :---: |
| ![Galerie de modèles](docs/images/modeles.png) | ![Panneau Données avec cinq lignes importées](docs/images/donnees.png) |
| **Étiquetage alimentaire** | **Diagnostic de l’imprimante** (simulée) |
| ![Étiquette alimentaire avec ingrédients et allergènes](docs/images/alimentaire.png) | ![Diagnostic : langage, modèle, état et support](docs/images/diagnostic.png) |

## Installation

### Application de bureau (conseillée)

Elle imprime directement sur les imprimantes, sans logiciel intermédiaire. Les fichiers sont dans la [dernière version](https://github.com/Pradotec/mylabelzebra/releases/latest).

| Système | Fichier | Premier lancement |
| --- | --- | --- |
| **macOS 11+**, Apple Silicon et Intel | `…_universal.dmg` | Clic droit sur l’app → *Ouvrir* |
| **Windows 10/11** | `…_x64-setup.exe`, sans droits administrateur | *Informations complémentaires* → *Exécuter quand même* |
| **Windows, parc de postes** | `…_x64_fr-FR.msi` | Idem |

> [!NOTE]
> Les applications ne sont pas encore signées, d’où l’avertissement au premier lancement. Si macOS indique que l’app « est endommagée », lancez `xattr -cr /Applications/MyLabelZebra.app` dans le Terminal.

Il n’y a pas de mise à jour automatique : installez la nouvelle version par-dessus l’ancienne, vos étiquettes sont conservées.

### Version web, avec Docker

```bash
git clone https://github.com/Pradotec/mylabelzebra.git
cd mylabelzebra
docker compose up -d
```

Ouvrez ensuite <http://localhost:8080>. Pour un autre port : `MLZ_PORT=9000 docker compose up -d`.

L’hébergement est réservé à un usage personnel ou interne (voir la [licence](#licence)). Autres hébergements, HTTPS et proxy : [docs/installation.md](docs/installation.md).

## Prise en main

1. **Choisissez un format** : le menu de taille, en haut à droite, ou un des **Modèles**.
2. **Ajoutez des éléments** avec la barre d’outils : *Texte*, *Code-barres*, *QR*, *Image*, *Forme*, *Tableau*. Les réglages courants de l’élément sélectionné sont sur la deuxième barre, les autres dans *Propriétés*.
3. **Importez vos données** : *Données* → *Importer un fichier CSV ou Excel*, ou collez des cellules. Cliquez sur une colonne pour insérer son champ.
4. **Choisissez l’imprimante par défaut** dans le menu de l’imprimante, puis cliquez sur **Imprimer**.
5. **Enregistrez** avec Ctrl+S. *Fichier* → *Exporter l’étiquette* crée un fichier à sauvegarder ou à partager.

Les champs acceptent des filtres :

| Champ | Résultat |
| --- | --- |
| `{{prix\|prix}}` | `12,50 €` |
| `{{nom\|maj}}` | Nom en majuscules |
| `{{fabrication\|jours:+21\|date:JJ/MM/AAAA}}` | Date de fabrication + 21 jours |
| `{{?Lot}}` | Valeur demandée à l’impression |
| `{{numero}}` | Numéro de série |

<details>
<summary><b>Raccourcis clavier utiles</b></summary>

<br>

| Raccourci | Action |
| --- | --- |
| Ctrl+P | Imprimer tout de suite |
| Ctrl+Maj+P | Ouvrir la fenêtre d’impression |
| Ctrl+S | Enregistrer |
| Ctrl+Z / Ctrl+Y | Annuler / rétablir |
| Ctrl+D | Dupliquer |
| Ctrl+G | Grouper |
| Ctrl+Maj+L | Verrouiller la position (le contenu reste modifiable) |
| Entrée ou double-clic | Modifier le texte |
| Espace maintenu | Déplacer la vue |
| Ctrl+0 | Ajuster à la fenêtre |

Sur macOS, Cmd remplace Ctrl. [Liste complète](docs/editeur.md#raccourcis-clavier).

</details>

## Imprimantes

| Langage | Imprimantes | App de bureau | Web | Export |
| --- | --- | :---: | :---: | :---: |
| **ZPL** | Zebra et compatibles | ✅ | Browser Print | `.zpl` |
| **EPL / ESim** | Zebra LP / TLP 2844…, Honeywell et Intermec en ESim | ✅ | — | `.epl` |
| **Direct Protocol** | Honeywell et Intermec PC42, PC43, PM43, PD43… | ✅ | — | `.dp` |
| **IPL** | Intermec PF4i, PM4i, PX4i, EasyCoder… | ✅ | — | `.ipl` |
| **Pilote du système** | Imprimantes de bureau, planches Avery | ✅ | ✅ | PDF, PNG, JPG, SVG |

- **Connexion** : l’app de bureau envoie directement sur le réseau (port 9100) ou par la file d’impression du système, utile en USB. Dans le navigateur, il faut installer [Zebra Browser Print](https://www.zebra.com/us/en/support-downloads/software/printer-software/browser-print.html).
- **Voyant** : vert si l’imprimante réseau est en ligne, rouge si elle est hors ligne ou injoignable.
- **Diagnostic** : langage accepté, modèle, état et support, selon ce que l’imprimante sait répondre. Rien n’est imprimé.

> [!IMPORTANT]
> L’impression directe et la détection ont été testées avec des imprimantes **simulées**, d’après les manuels des fabricants, et pas encore sur du matériel réel. Faites un essai avant une mise en production, et [signalez](https://github.com/Pradotec/mylabelzebra/issues) ce qui ne va pas.

Détails et réglages : [docs/impression-et-export.md](docs/impression-et-export.md).

## Fonctionnalités

<details open>
<summary><b>Éditeur</b></summary>

- Texte ajusté à sa boîte, courbé ou inversé ; images tramées pour l’impression thermique ; 22 formes, symboles d’entretien textile, pictogrammes de danger, tableaux.
- Calques, groupes, alignement, repères, règles en mm ou en pouces, 80 étapes d’annulation.
- Interface **simple** (barres d’outils en haut) ou **complète** (barres latérales), en français et en anglais, utilisable sur mobile.

</details>

<details>
<summary><b>Codes-barres et GS1</b></summary>

- CODE 128, CODE 39, CODE 93, ITF, Codabar, EAN-13, EAN-8, UPC-A, UPC-E, SSCC-18, GS1-128, GS1 DataBar (omnidirectionnel, empilé, Expanded).
- QR Code, Data Matrix, GS1 DataMatrix, PDF417, Aztec, GS1 QR Code, GS1 Digital Link.
- Clés de contrôle vérifiées à la saisie, assistant GS1, compteur SSCC sans doublon, EAN-13 à poids ou prix variable.

</details>

<details>
<summary><b>Données</b></summary>

- CSV, TSV, Excel, OpenDocument, copier-coller depuis un tableur, lien Google Sheets.
- Filtres de prix, de date et de calcul, conditions d’affichage, numérotation, valeurs saisies à l’impression.

</details>

<details>
<summary><b>Étiquetage alimentaire</b> (une aide, pas un conseil réglementaire)</summary>

- Allergènes en gras, DLC et DDM, tableau nutritionnel, vérification des mentions INCO et de la hauteur de x.
- Estampille sanitaire, signe ℮, bibliothèque de pictogrammes.

</details>

<details>
<summary><b>Impression, export et outils</b></summary>

- Impression rapide, file d’impression, historique avec réimpression à l’identique, rouleaux de plusieurs étiquettes de front.
- **Mode poste** : on scanne un code, l’étiquette sort.
- Visionneuse et vérificateur ZPL, avec conversion en étiquette modifiable.
- Étiquettes transporteur : ZPL envoyé tel quel, PDF et images convertis en ZPL.
- Impression pilotée par un lien ou par `postMessage` : [docs/integration.md](docs/integration.md).

</details>

## Confidentialité

Aucun compte, aucune télémétrie, aucun envoi de vos étiquettes ou de vos données à un serveur.

- **Stockage** : étiquettes, historique, compteur SSCC et préférences restent sur l’appareil. Ils ne sont **ni synchronisés ni sauvegardés** : exportez les étiquettes importantes.
- **Réseau** : l’application ne contacte que vos imprimantes, Zebra Browser Print sur votre poste et le lien Google Sheets que vous saisissez.

## Limites connues

<details>
<summary>Afficher la liste</summary>

<br>

- Planches Avery : les dimensions suivent les gabarits publiés (marges et pas vérifiés pour retomber exactement sur la page), mais chaque imprimante de bureau décale un peu la page. Faites une impression test sur papier ordinaire à 100 %, puis corrigez avec « Calibrage de l’imprimante » (décalage X/Y en mm) dans la fenêtre des planches.
- La visionneuse ZPL gère les orientations N/R/I/B (`^A`, `^FW`, codes-barres) et les origines `^FO`/`^FT`, mais elle imite les polices Zebra : `^A0` est rendue par une linéale grasse condensée, les polices bitmap A–H par une police à chasse fixe aux mêmes dimensions de cellule. L’aperçu reste approximatif au pixel près.
- Le texte natif ZPL utilise la police `^A0` de l’imprimante, dont les métriques diffèrent d’Arial. Dès qu’une ligne frôle le bord de sa boîte, ou que la police n’est pas une sans-serif courante, le texte est envoyé en image pour rester fidèle à l’écran. L’option « ZPL : envoyer ce texte en image » force ce comportement pour un texte donné.
- ZPL et gris : une imprimante thermique n’imprime que des points noirs. Les gris (textes, formes, fond) sont donc tramés (trame ordonnée 8×8 alignée sur les points d’impression), avec une densité égale au gris choisi. Les codes-barres et QR restent toujours en noir pur pour rester lisibles.
- Changer la taille de l’étiquette met le contenu à l’échelle et le recentre (« Adapter à la taille »), ou le garde tel quel en le ramenant dans l’étiquette (« Garder la taille ») : réglage dans le menu de taille.
- Allergènes : le repérage se fait sur une liste de mots (français) ; il ne remplace pas la vérification réglementaire de la liste d’ingrédients. Un mot ambigu (« noix » seul, « crème » d’un dessert sans lait…) est mis en gras par prudence ; ajoutez les cas propres à vos recettes dans la liste complémentaire. Plus généralement, les aides à l’étiquetage alimentaire ne sont **pas un conseil réglementaire**.
- Formats : un `|` ne peut pas figurer dans l’argument d’un filtre (`remplacer`, `defaut`). `date:` lit les dates jour/mois/année (convention française) : une date américaine mm/jj/aaaa sera mal lue.
- GS1-128 : la reconstruction « (AI)valeur » dans la visionneuse ZPL repose sur une table des longueurs d’AI courantes ; un AI exotique est affiché comme Code 128 brut (barres identiques). Les caractères GS1 autorisés dans les AI alphanumériques sont limités aux lettres sans accent, chiffres et ponctuation simple (pas d’espace).
- Impression pilotée : la page doit être ouverte dans le navigateur où les modèles sont enregistrés (stockage local) ; l’impression navigateur (« ordinateur ») ouvre toujours la boîte de dialogue d’impression du navigateur.
- Volumes : 5 000 lignes de données importées au maximum, 500 étiquettes pour une série numérotée, 50 étiquettes dans « Mes étiquettes », 500 travaux (et 40 Mo) dans l’historique.
- Hébergement dans un sous-dossier (ex. GitHub Pages `https://user.github.io/mylabelzebra/`) : le service worker et le manifeste utilisent des chemins absolus (`/sw.js`, `/`) ; l’application fonctionne mais le mode hors ligne n’est pas garanti. Préférez une racine de domaine (voir [installation](docs/installation.md#github-pages)).
- `bwip-js` (moteur de codes-barres, ~240 Ko compressé) reste le plus gros fichier chargé au démarrage. jsPDF, JSZip, SheetJS et pdf.js ne sont chargés qu’au premier export, import Excel ou import PDF.
- `xlsx` est la version 0.20.3 distribuée par SheetJS (cdn.sheetjs.com), qui corrige les failles de la 0.18.5 de npm : `npm ci` doit pouvoir joindre `cdn.sheetjs.com`.

</details>

## Documentation

| Utiliser | Installer et intégrer |
| --- | --- |
| [Éditeur et raccourcis](docs/editeur.md) | [Installation et hébergement](docs/installation.md) |
| [Données, champs et filtres](docs/donnees-et-fusion.md) | [Application de bureau](docs/application-bureau.md) |
| [Codes-barres et GS1](docs/codes-barres-gs1.md) | [Impression pilotée](docs/integration.md) |
| [Étiquetage alimentaire](docs/etiquetage-alimentaire.md) | [Développement](docs/developpement.md) |
| [Impression et export](docs/impression-et-export.md) | [Feuille de route Rust](docs/migration-rust.md) |
| [Étiquettes transporteur](docs/etiquettes-transporteur.md) | [Contribuer](CONTRIBUTING.md) |
| [Visionneuse ZPL](docs/visionneuse-zpl.md) | [FAQ et dépannage](docs/faq.md) |

## Développement

Interface en React et TypeScript, application de bureau en [Tauri 2](https://tauri.app), envoi aux imprimantes en Rust. Il faut **Node.js 22.13+**, et [Rust](https://rustup.rs) avec les [prérequis de Tauri](https://tauri.app/start/prerequisites/) pour l’app de bureau.

```bash
npm ci
npm run dev              # version web : http://localhost:5173
npm run desktop:dev      # application de bureau
npm test                 # tests de l’interface
npm run build            # types + version web dans dist/
cargo test --workspace   # tests Rust
```

| Dossier | Contenu |
| --- | --- |
| `src/` | Interface, rendu, données |
| `src/zpl/`, `src/printLang/` | Génération ZPL, EPL, DP, IPL et détection du langage |
| `src-tauri/` | Application de bureau |
| `crates/mlz-printer/` | Envoi direct aux imprimantes |
| `docs/` | Documentation |

Le travail se fait sur **`dev`**. Une nouvelle version fusionnée dans **`main`** publie automatiquement les installateurs. Bugs et propositions sont les bienvenus : voir [CONTRIBUTING.md](CONTRIBUTING.md).

## English

MyLabelZebra is a label designer for thermal and office printers, available as a macOS / Windows app and as a self-hosted web app. Design labels with text, 20 barcode symbologies, images and tables, merge CSV / Excel data, and print in **ZPL, EPL, Honeywell Direct Protocol or Intermec IPL**, or export to PDF, PNG, JPG and SVG. Your labels and data stay on your device.

- **Install**: get the [latest release](https://github.com/Pradotec/mylabelzebra/releases/latest), or run `docker compose up -d` and open <http://localhost:8080>.
- **Language**: *Préférences* → *Langue*, or add `?lang=en` to the web address.
- **Hardware**: direct printing has only been tested against simulated printers so far.
- **License**: source-available, **not open source**. Free for study, personal and internal use; commercial use is subject to a 5 % revenue share; hosting for third parties requires written agreement. See [LICENSE](LICENSE). Documentation is in French.

## Licence

MyLabelZebra est publié sous la **Commercial Source License – Revenue Share v1.0** (© 2026 MASSON Thomas). C’est une licence **à source disponible, pas une licence open source** (non approuvée par l’OSI). En résumé :

- **gratuit** pour consulter, étudier et évaluer le code, pour un **usage personnel** et pour un **usage interne** au sein d’une organisation (y compris pour ses propres activités), tant que le logiciel n’est ni mis à disposition de tiers ni commercialisé séparément ;
- **modifications et forks non commerciaux** autorisés, sous la même licence et en conservant les mentions ;
- **usage commercial** (produit ou service payant qui intègre le logiciel) soumis à une **redevance de 5 % du revenu net attribuable**, avec relevés trimestriels ;
- **interdits sans accord écrit** du titulaire : offre en **SaaS / service hébergé pour des tiers** (même gratuit), revente ou distribution commerciale de copies, fork commercial ;
- droit français ; demandes commerciales : contact@thomasmasson.fr.

Ce résumé est indicatif : **seul le texte du fichier [LICENSE](LICENSE) fait foi.**

Bibliothèques principales : React, Konva / react-konva, bwip-js, jsPDF, JSZip, PapaParse, SheetJS (xlsx), pdf.js, zustand, lucide-react — chacune sous sa propre licence. « Zebra », « ZPL », « Avery », « DYMO », « Brother », « Rollo », « Honeywell », « Intermec » et « GS1 » sont des marques de leurs propriétaires respectifs ; ce projet n’est affilié à aucun d’eux.
