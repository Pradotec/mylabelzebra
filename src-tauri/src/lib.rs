//! Application de bureau MyLabelZebra : l'interface web (dist/) dans une fenêtre native,
//! plus les fonctions que le navigateur ne permet pas — impression Zebra directe (réseau
//! et file système, sans Browser Print) et enregistrement de fichiers où l'on veut.
//!
//! L'interface détecte l'application (`src/platform.ts`) et appelle les commandes
//! ci-dessous ; dans un navigateur, elle garde son fonctionnement habituel.

mod prefs;

use std::time::Duration;

use mlz_printer::{SystemPrinter, Target};
use tauri::ipc::{InvokeBody, Request};
use tauri::{Manager, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

/// Délai maximal accepté depuis l'interface (gros travaux ZPL).
const MAX_TIMEOUT_MS: u64 = 15 * 60 * 1000;

fn timeout(ms: Option<u64>, default: u64) -> Duration {
    Duration::from_millis(ms.unwrap_or(default).clamp(100, MAX_TIMEOUT_MS))
}

/// Exécute une opération bloquante (réseau, spouleur) hors du fil de l'interface.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> mlz_printer::Result<T> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Imprimantes déclarées dans le système (pilote Zebra USB, files CUPS…).
#[tauri::command]
async fn printers_system() -> Result<Vec<SystemPrinter>, String> {
    blocking(mlz_printer::system_printers).await
}

/// Envoie du ZPL (ou toute commande) tel quel à l'imprimante `uid`.
///
/// Avec `binary`, chaque caractère (U+0000 à U+00FF) devient un octet : c'est ainsi que
/// passent les images binaires d'EPL (`GW`) et de Direct Protocol (`PRBUF`).
#[tauri::command]
async fn printer_write(uid: String, data: String, timeout_ms: Option<u64>, binary: Option<bool>) -> Result<(), String> {
    let target = Target::parse(&uid).map_err(|e| e.to_string())?;
    let t = timeout(timeout_ms, 20_000);
    let bytes = if binary.unwrap_or(false) { latin1_bytes(&data)? } else { data.into_bytes() };
    blocking(move || mlz_printer::write(&target, &bytes, t)).await
}

/// Convertit une chaîne « un caractère = un octet » en octets.
fn latin1_bytes(data: &str) -> Result<Vec<u8>, String> {
    data.chars()
        .map(|c| u8::try_from(u32::from(c)).map_err(|_| format!("caractère hors octet dans les données binaires : U+{:04X}", u32::from(c))))
        .collect()
}

/// Envoie une commande et renvoie la réponse de l'imprimante (imprimantes réseau).
#[tauri::command]
async fn printer_query(uid: String, cmd: String, timeout_ms: Option<u64>) -> Result<String, String> {
    let target = Target::parse(&uid).map_err(|e| e.to_string())?;
    let t = timeout(timeout_ms, 3_000);
    let bytes = blocking(move || mlz_printer::query(&target, cmd.as_bytes(), t)).await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// L'imprimante est-elle en ligne ? (connexion TCP seule, rien n'est envoyé)
#[tauri::command]
async fn printer_ping(uid: String, timeout_ms: Option<u64>) -> Result<mlz_printer::Ping, String> {
    let target = Target::parse(&uid).map_err(|e| e.to_string())?;
    let t = timeout(timeout_ms, 2_000);
    tauri::async_runtime::spawn_blocking(move || mlz_printer::ping(&target, t))
        .await
        .map_err(|e| e.to_string())
}

/// Page d'accueil web de l'imprimante (identification du modèle).
#[tauri::command]
async fn printer_http(uid: String, timeout_ms: Option<u64>) -> Result<String, String> {
    let target = Target::parse(&uid).map_err(|e| e.to_string())?;
    let t = timeout(timeout_ms, 3_000);
    blocking(move || mlz_printer::http_home(&target, t)).await
}

/// Enregistre un fichier produit par l'interface : boîte « Enregistrer sous » native.
/// Corps de la requête : les octets bruts ; en-tête `x-file-name` : nom proposé
/// (encodé URI). Renvoie le chemin choisi, ou rien si l'utilisateur annule.
#[tauri::command]
async fn save_file(app: tauri::AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("corps attendu : octets bruts".into());
    };
    let bytes = bytes.clone();
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .unwrap_or_else(|| "etiquette".into());
    let ext = std::path::Path::new(&name).extension().and_then(|e| e.to_str()).map(str::to_owned);
    tauri::async_runtime::spawn_blocking(move || {
        let mut dlg = app.dialog().file().set_file_name(&name);
        if let Some(ext) = &ext {
            dlg = dlg.add_filter(ext.to_uppercase(), &[ext.as_str()]);
        }
        let Some(path) = dlg.blocking_save_file() else { return Ok(None) };
        let path = path.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
        Ok(Some(path.display().to_string()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Décodage de `encodeURIComponent` (les en-têtes HTTP n'acceptent que l'ASCII).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() && s.is_char_boundary(i + 3) {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Enregistre une préférence de l'interface dans le fichier de l'application.
#[tauri::command]
fn pref_set(prefs: tauri::State<'_, prefs::Prefs>, key: String, value: serde_json::Value) -> Result<(), String> {
    prefs.set(key, value)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            printers_system,
            printer_write,
            printer_query,
            printer_ping,
            printer_http,
            save_file,
            pref_set
        ])
        .setup(|app| {
            let prefs = prefs::Prefs::load(app.path().app_config_dir()?.join("preferences.json"));
            // la fenêtre (« create: false » dans tauri.conf.json) est créée ici pour que les
            // préférences soient là avant l'interface
            let script = prefs.init_script();
            app.manage(prefs);
            let conf = app.config().app.windows[0].clone();
            WebviewWindowBuilder::from_config(app.handle(), &conf)?.initialization_script(script).build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("démarrage de l'application");
}

#[cfg(test)]
mod tests {
    use super::{latin1_bytes, percent_decode};

    #[test]
    fn latin1_maps_chars_to_bytes() {
        assert_eq!(latin1_bytes("A\u{0}\u{ff}\u{80}").unwrap(), vec![0x41, 0, 0xff, 0x80]);
        assert!(latin1_bytes("€").is_err());
    }

    #[test]
    fn decodes_uri_components() {
        assert_eq!(percent_decode("%C3%A9tiquette%20lot%2012.zpl"), "étiquette lot 12.zpl");
        assert_eq!(percent_decode("simple.pdf"), "simple.pdf");
        assert_eq!(percent_decode("bad%zz%"), "bad%zz%");
    }
}
