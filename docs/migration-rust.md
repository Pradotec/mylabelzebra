# Migration vers Rust : analyse et feuille de route

Objectif : une seule base de code pour **une application macOS, une application Windows et la version web**, avec une logique métier en Rust, fiable et partagée.

## Point de départ (décembre 2026)

- Environ 23 500 lignes de TypeScript et 5 800 lignes de tests (Vitest, plus de 600 tests).
- **Interface** (`src/components/`, environ 8 700 lignes) : React, zustand, éditeur canvas Konva (poignées, repères intelligents, glisser-déposer, outil Main, menus contextuels).
- **Logique** (environ 13 000 lignes) : modèle et migrations, champs et filtres, ZPL (génération, `^GFA`, Code 128, interpréteur), SSCC, travaux d'impression, import de données, conformité alimentaire. Elle est déjà isolée de l'interface et bien testée.
- L'architecture s'y prête : un `LabelDoc` en unités indépendantes de la résolution, et une chaîne unique `resolve → flow → textLayout → sorties` (voir [developpement.md](developpement.md#architecture-de-rendu)).

## Décision

**Tauri 2 + un cœur Rust partagé, en gardant l'interface React.**

```
crates/
  mlz-printer/   ✅ envoi direct aux imprimantes (fait)
  mlz-core/      ⏳ modèle, migrations, champs/filtres, ZPL, SSCC, import de données
  mlz-wasm/      ⏳ mlz-core compilé en WebAssembly pour la version web
src-tauri/       ✅ application de bureau : interface web + commandes natives
src/             interface React, appelle le natif via src/platform.ts
```

Pourquoi pas une interface 100 % Rust (Dioxus, Leptos, egui, Slint) : il faudrait réécrire environ 8 700 lignes d'interface et l'éditeur Konva, soit des mois de travail pour un résultat visible identique, avec un risque élevé de régressions. La question pourra se reposer une fois le cœur migré. L'interface ne dépendra alors plus que du cœur.

Pourquoi Tauri plutôt qu'Electron : environ 10 Mo contre plus de 100 Mo, la WebView du système, et le Rust côté natif, qui est la cible de la migration.

## Répartition

### Passe en Rust

| Module actuel | En Rust | Difficulté | Remarque |
|---|---|---|---|
| `zebra.ts` (Browser Print) | `mlz-printer` | — | ✅ **Fait** : TCP 9100 + spouleur Windows / CUPS en mode brut |
| `util.ts` `downloadBlob` | commande `save_file` | — | ✅ **Fait** : « Enregistrer sous » natif |
| `types.ts`, `elements.ts`, `migrate.ts` | `serde`, `serde_json` | Faible | Les fixtures `src/__fixtures__/*.mlz.json` deviennent les tests de non-régression |
| `zpl/generate.ts`, `gfa.ts`, `code128.ts` | Rust pur | Moyenne | Meilleur candidat suivant : déterministe, critique, déjà très testé |
| `zpl/parse.ts` (visionneuse, vérificateur) | Rust pur | Moyenne | |
| `render/resolve.ts`, `flow.ts` (champs, filtres, dates, `calc`) | `chrono` + petit analyseur | Moyenne | |
| `sscc.ts` | fichier + verrou (`fs4`) côté bureau | Faible | Verrou réel entre fenêtres et processus (aujourd'hui : `navigator.locks` + `BroadcastChannel`) |
| `data.ts` (CSV, Excel, ODS) | `csv`, `calamine` | Faible | `calamine` remplace SheetJS |
| `storage.ts` | SQLite (`rusqlite`) côté bureau, IndexedDB côté web | Faible | Plus de quota ni de limite de 50 étiquettes |
| Export PDF (jsPDF) | `krilla` ou `printpdf` | Moyenne | |

### Reste en JavaScript (au moins au début)

- **Rendu canvas et mise en page du texte** (`render/draw.ts`, `textLayout.ts`) : ils dépendent de `measureText` et des polices du système. Le passage en Rust (`tiny-skia` + `cosmic-text`) oblige à **embarquer les polices** et à garantir que l'écran Konva mesure exactement pareil. Sinon on casse la règle « une seule mise en page du texte ». C'est le dernier chantier, à ne faire que s'il apporte quelque chose.
- **Codes-barres** (bwip-js, 20 symbologies) : les crates Rust (`rxing`, `qrcode`, `datamatrix`, `barcoders`) ne couvrent pas GS1 DataBar, Aztec, PDF417 et GS1 Digital Link avec la même fiabilité. On garde bwip-js tant qu'on n'a pas de tests de parité module par module.
- **Lecture des PDF transporteur** (pdf.js) : l'alternative `pdfium-render` impose d'embarquer le binaire pdfium.
- **Interface** : React et Konva.

## Étapes

### 1. Application de bureau ✅ (fait)

- Espace de travail Cargo, `src-tauri/` (Tauri 2), icônes, CSP, installateurs `.dmg`, `.msi` et `.exe` en CI (`desktop.yml`).
- `crates/mlz-printer` : imprimantes réseau (écriture et lecture de `~HS`, `~HI`, `^HH`), imprimantes du système en mode brut. Testé avec une imprimante TCP simulée ; le code Windows est vérifié en CI (`clippy --target x86_64-pc-windows-msvc`).
- `src/platform.ts` : seul point de contact avec Tauri. `zebra.ts` choisit le transport ; la version web est inchangée.
- Détails et limites : [application-bureau.md](application-bureau.md).

### 2. `mlz-core` : modèle et ZPL

Ordre conseillé, un module à la fois, chacun livrable seul :

1. **Modèle et migrations** : `LabelDoc` en `serde`, `FORMAT_VERSION`, `MIGRATIONS`, `LEGACY_FIXES`, éléments inconnus conservés. Critère : toutes les fixtures se chargent et l'aller-retour JSON donne un résultat identique à celui de TypeScript.
2. **`^GFA` et Code 128** : purs, petits, faciles à comparer.
3. **Générateur ZPL natif** : les éléments qui demandent un rendu (`needsRaster`) continuent de passer par le canvas JS, qui fournit le bitmap.
4. **Champs et filtres** (`resolve.ts`).
5. **Interpréteur ZPL** (visionneuse).

**Méthode de bascule** : pour chaque module, on porte d'abord les tests Vitest en Rust, puis un **test de parité** fait tourner les deux implémentations sur le même corpus (modèles, fixtures, documents générés). La bascule n'a lieu qu'avec une sortie identique octet par octet. L'implémentation TypeScript est supprimée ensuite, pas avant.

**La règle de compatibilité du format de fichier** ([developpement.md](developpement.md#format-de-fichier-et-compatibilité)) s'applique telle quelle côté Rust : fixtures jamais modifiées, migration obligatoire pour toute rupture.

### 3. WebAssembly pour la version web

`mlz-wasm` (`wasm-bindgen`) expose `mlz-core` à la version web. Le même code tourne dans l'application (natif) et dans le navigateur (WASM). Le site statique, Docker, la PWA et le mode hors ligne restent inchangés. Points d'attention : taille du `.wasm` (chargement à la demande, comme jsPDF aujourd'hui) et `script-src 'wasm-unsafe-eval'` dans la CSP (déjà prévu dans `tauri.conf.json`).

### 4. Stockage et SSCC côté bureau

SQLite pour les étiquettes, l'historique et le journal SSCC, avec un verrou de fichier pour le compteur. Il faut prévoir une importation des données du navigateur (fichier d'export) pour les utilisateurs qui passent à l'application.

### 5. Plus tard, si utile

- Ouvrir `.mlz.json` par double-clic (associations de fichiers + événement d'ouverture).
- Mise à jour automatique (`tauri-plugin-updater`, avec signature des mises à jour).
- Rendu raster et codes-barres en Rust, puis éventuellement une interface Rust native.
- Découverte automatique des imprimantes réseau (mDNS / SNMP).
