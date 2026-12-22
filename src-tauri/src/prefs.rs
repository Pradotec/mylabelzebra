//! Préférences de l'application (imprimantes, langage de chacune, imprimante par défaut…)
//! dans un fichier du dossier de configuration.
//!
//! La webview écrit son `localStorage` en différé : un réglage fait juste avant la fermeture
//! peut se perdre. L'interface recopie donc ici chaque préférence, et la retrouve au
//! démarrage suivant (`window.__MLZ_PREFS__`, voir `src/storage.ts`).

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{Map, Value};

pub struct Prefs {
    path: PathBuf,
    map: Mutex<Map<String, Value>>,
}

impl Prefs {
    /// Lit le fichier. Illisible : il est mis de côté (`.bak`) et l'on repart de zéro.
    pub fn load(path: PathBuf) -> Self {
        let map = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|_| {
                let _ = fs::rename(&path, path.with_extension("bak"));
                Map::new()
            }),
            Err(_) => Map::new(),
        };
        Self { path, map: Mutex::new(map) }
    }

    /// Enregistre une préférence ; le fichier est sur le disque au retour.
    pub fn set(&self, key: String, value: Value) -> Result<(), String> {
        let mut map = self.map.lock().map_err(|e| e.to_string())?;
        if map.get(&key) == Some(&value) {
            return Ok(());
        }
        map.insert(key, value);
        write_atomic(&self.path, &serde_json::to_vec_pretty(&*map).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
    }

    /// Script exécuté avant l'interface : met les préférences à sa disposition.
    pub fn init_script(&self) -> String {
        let json = self
            .map
            .lock()
            .ok()
            .and_then(|m| serde_json::to_string(&*m).ok())
            .unwrap_or_else(|| "{}".into());
        // une chaîne JSON est aussi une chaîne JavaScript valide
        format!("window.__MLZ_PREFS__ = JSON.parse({});", Value::String(json))
    }
}

/// Écrit à côté puis renomme : une coupure ne laisse jamais un fichier à moitié écrit.
fn write_atomic(path: &Path, data: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    let mut f = fs::File::create(&tmp)?;
    f.write_all(data)?;
    f.sync_all()?;
    drop(f);
    fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mlz-prefs-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn survives_a_restart() {
        let d = dir("restart");
        let path = d.join("preferences.json");
        let key = "zebra.settings.tcp://10.0.0.2:9100";
        Prefs::load(path.clone()).set(key.into(), json!({"lang": "dp"})).unwrap();
        Prefs::load(path.clone()).set("printer".into(), json!("zebra")).unwrap();
        let again = Prefs::load(path);
        assert_eq!(again.map.lock().unwrap()[key], json!({"lang": "dp"}));
        assert_eq!(again.map.lock().unwrap()["printer"], json!("zebra"));
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn unreadable_file_is_set_aside() {
        let d = dir("bad");
        fs::create_dir_all(&d).unwrap();
        let path = d.join("preferences.json");
        fs::write(&path, b"{oups").unwrap();
        let p = Prefs::load(path.clone());
        assert!(p.map.lock().unwrap().is_empty());
        assert!(path.with_extension("bak").exists());
        p.set("a".into(), json!(1)).unwrap();
        assert!(path.exists());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn script_escapes_quotes() {
        let d = dir("script");
        let p = Prefs::load(d.join("preferences.json"));
        p.set("n".into(), json!("L'\"atelier\"\\")).unwrap();
        let s = p.init_script();
        let lit = s.strip_prefix("window.__MLZ_PREFS__ = JSON.parse(").unwrap().strip_suffix(");").unwrap();
        let inner: String = serde_json::from_str(lit).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&inner).unwrap(), json!({"n": "L'\"atelier\"\\"}));
        fs::remove_dir_all(d).unwrap();
    }
}
