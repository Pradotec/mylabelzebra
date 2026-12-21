# Application de bureau (macOS, Windows)

MyLabelZebra existe aussi en application de bureau. C'est **la même interface** que la version web, dans une fenêtre native ([Tauri 2](https://tauri.app)), avec en plus :

- **l'impression Zebra sans Browser Print** :
  - **imprimantes réseau** : envoi direct du ZPL sur le port 9100, état (`~HS`) et réglages (`~HI`, `^HH`) lus sur la même connexion ;
  - **imprimantes du système** (USB avec pilote ZDesigner, files CUPS sur macOS) : envoi en mode brut. Le système ne relaie pas les réponses de l'imprimante : l'état n'est pas vérifié et l'impression part sans confirmation ;
  - Zebra Browser Print reste utilisable s'il est installé : ses imprimantes s'ajoutent à la liste ;
- **les fichiers enregistrés où vous voulez** : chaque téléchargement (ZPL, PDF, PNG, JSON…) ouvre la boîte « Enregistrer sous » du système ;
- **les liens externes** (aide Zebra, documentation) s'ouvrent dans votre navigateur.

Tout le reste (éditeur, données, codes-barres, exports, historique, SSCC) fonctionne exactement comme dans la version web, et les données restent sur l'ordinateur.

## Utiliser une imprimante réseau

1. **Imprimer** → *Réglages Zebra* (ou *Options* → *Imprimante Zebra…*).
2. Dans *Ajouter une imprimante réseau*, saisissez un nom (facultatif) et l'adresse de l'imprimante : `192.168.1.50`, `zebra-quai1.local` ou `192.168.1.50:6101` (port 9100 par défaut).
3. **Ajouter** : l'imprimante est sélectionnée. **Vérifier l'état** doit afficher *Prête*.

L'adresse IP s'imprime avec la configuration de l'imprimante (maintenir le bouton FEED quelques secondes sur la plupart des modèles). Donnez-lui une adresse fixe (réservation DHCP) pour ne pas avoir à la ressaisir.

Les imprimantes Honeywell et Intermec (Direct Protocol, ESim, IPL) et les Zebra EPL sont aussi prises en charge : voir « Autres langages » dans `impression-et-export.md`.

## Installer

La dernière version se télécharge dans les **Releases** du dépôt (publiques).

Les installateurs sont construits par GitHub Actions, workflow **Applications de bureau** (`.github/workflows/desktop.yml`). Le dépôt a deux branches :

- **`dev`, l'espace de travail** : chaque push qui modifie l'application (interface, Rust, dépendances) construit les installateurs pour les tester. Onglet *Actions* → le run → section *Artifacts* → `MyLabelZebra-macOS` ou `MyLabelZebra-Windows` (archives ZIP, conservées 30 jours).
- **`main`, la branche des versions** : chaque push qui apporte une nouvelle `version` dans `package.json` publie automatiquement la **release publique** `v<version>` avec les installateurs macOS et Windows. La release n'est rendue publique qu'une fois les deux systèmes construits. Si la version a déjà une release, les installateurs sont construits sans nouvelle release (avertissement dans le run).

Publier une version :

1. sur `dev`, passez `"version"` de `package.json` à la nouvelle version (ex. `1.1.0`) et poussez. Vérifiez les installateurs du run ;
2. fusionnez `dev` dans `main` (pull request `dev` → `main`, ou en local) :

```bash
git checkout main
```

```bash
git merge --ff-only dev
```

```bash
git push origin main
```

3. la release `v1.1.0` apparaît dans *Releases* une vingtaine de minutes plus tard.

| Système | Fichier | Premier lancement (sans signature) |
|---|---|---|
| macOS 11+ (Apple Silicon et Intel) | `MyLabelZebra_x.y.z_universal.dmg` | Glisser l'app dans *Applications*, puis clic droit → *Ouvrir* → *Ouvrir*. Si macOS indique que l'app « est endommagée » : `xattr -cr /Applications/MyLabelZebra.app` dans le Terminal |
| Windows 10/11 | `MyLabelZebra_x.y.z_x64-setup.exe` (sans droits administrateur) ou `MyLabelZebra_x.y.z_x64_fr-FR.msi` (déploiement en parc) | SmartScreen → *Informations complémentaires* → *Exécuter quand même*. WebView2 est installé si besoin |

### Signature (avant diffusion)

Sans signature, macOS et Windows affichent des avertissements. Pour les supprimer :

- **macOS** : compte Apple Developer (99 $/an), certificat *Developer ID Application*. Dans *Settings* → *Secrets and variables* → *Actions* du dépôt, ajoutez `APPLE_CERTIFICATE` (fichier .p12 en base64 : `base64 -i certificat.p12`), `APPLE_CERTIFICATE_PASSWORD` et `APPLE_SIGNING_IDENTITY` (ex. `Developer ID Application: Nom (TEAMID)`). Pour la notarisation, ajoutez aussi `APPLE_ID`, `APPLE_PASSWORD` (mot de passe pour app, créé sur appleid.apple.com) et `APPLE_TEAM_ID`. Le workflow les utilise dès qu'ils existent ; sans eux, l'app est signée « ad hoc ».
- **Windows** : certificat de signature de code (OV/EV, ou Azure Trusted Signing). Voir la [documentation Tauri](https://tauri.app/distribute/sign/windows/) ; la configuration se fait dans `src-tauri/tauri.conf.json` (`bundle.windows`).

## Développer

Prérequis : Node 22.13+, [Rust](https://rustup.rs) stable, et les dépendances système de Tauri ([liste par système](https://tauri.app/start/prerequisites/)) : Xcode Command Line Tools sur macOS, Visual Studio Build Tools (C++) et WebView2 sur Windows, `libwebkit2gtk-4.1-dev` et `libgtk-3-dev` sous Linux.

```bash
npm ci
npm run desktop:dev      # fenêtre de l'application + rechargement à chaud de l'interface
npm run desktop:build    # installateurs du système courant dans target/release/bundle/
cargo test --workspace   # tests Rust
```

Organisation :

```
Cargo.toml                  espace de travail Rust
crates/mlz-printer/         envoi direct : TCP 9100 (écriture + lecture), file système en mode brut
                            (Windows : spouleur, type RAW ; macOS/Linux : lp -o raw)
src-tauri/
├── tauri.conf.json         fenêtre, CSP, installateurs
├── capabilities/           permissions de la fenêtre
└── src/lib.rs              commandes : printers_system, printer_write, printer_query, save_file
src/platform.ts             détection de l'application et appels aux commandes natives
```

Règle : le code de l'interface ne teste jamais Tauri directement, il passe par `src/platform.ts`. Les modules `@tauri-apps/*` sont chargés à la demande : la version web n'en télécharge rien. Les tests `src/zebraNative.test.ts` simulent le côté natif (`mockIPC`).

## Limites actuelles

- Ouvrir un fichier `.mlz.json` par double-clic (association de fichiers) n'est pas encore géré : utilisez *Options* → *Importer une étiquette*.
- Pas de mise à jour automatique : installez la nouvelle version par-dessus l'ancienne. Les étiquettes enregistrées sont conservées (stockage de la fenêtre de l'application).
- Les étiquettes enregistrées dans le navigateur ne sont pas reprises automatiquement par l'application (stockages séparés) : *Exporter l'étiquette* dans l'un, *Importer une étiquette* dans l'autre.
- L'impression « Cet ordinateur » utilise l'impression de la fenêtre : à vérifier sur chaque système avant diffusion.

La suite du chantier (cœur Rust partagé avec la version web) est décrite dans [migration-rust.md](migration-rust.md).
