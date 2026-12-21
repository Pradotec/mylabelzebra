//! Envoi direct de ZPL aux imprimantes, sans Zebra Browser Print.
//!
//! Deux cibles, désignées par un identifiant texte (`uid`) que l'interface mémorise :
//!
//! - `tcp://hôte:port` : imprimante réseau, port brut 9100 en général. Écriture et
//!   lecture (réponses à `~HS`, `~HI`, `^HH`) ;
//! - `spool://nom` : file d'impression du système (Windows : spouleur, type de données
//!   `RAW` ; macOS / Linux : CUPS, `lp -o raw`). Écriture seule : le système ne relaie
//!   pas les réponses de l'imprimante.

use std::fmt;
use std::io::{ErrorKind, Read, Write};
use std::net::{Shutdown, TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

use serde::Serialize;

mod spool;

pub const DEFAULT_PORT: u16 = 9100;

/// Imprimante cible.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    Tcp { host: String, port: u16 },
    Spool { name: String },
}

/// Imprimante déclarée dans le système (Windows, CUPS).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SystemPrinter {
    pub name: String,
    pub uid: String,
    #[serde(rename = "isDefault")]
    pub is_default: bool,
}

#[derive(Debug)]
pub enum Error {
    /// identifiant d'imprimante invalide
    BadTarget(String),
    /// la cible ne permet pas cette opération (lecture sur une file système)
    Unsupported(&'static str),
    /// délai dépassé
    Timeout,
    Io(std::io::Error),
    /// erreur rapportée par le système d'impression
    System(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::BadTarget(s) => write!(f, "imprimante invalide : {s}"),
            Error::Unsupported(s) => write!(f, "{s}"),
            Error::Timeout => write!(f, "l'imprimante ne répond pas (délai dépassé)"),
            Error::Io(e) => write!(f, "{e}"),
            Error::System(s) => write!(f, "{s}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        if matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::WouldBlock) {
            Error::Timeout
        } else {
            Error::Io(e)
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// Nom de file valide : non vide, sans caractère de contrôle, ne ressemble pas à une option.
fn valid_queue_name(name: &str) -> bool {
    !name.trim().is_empty() && !name.starts_with('-') && !name.chars().any(char::is_control)
}

/// Hôte valide : nom DNS, IPv4 ou IPv6 (éventuellement entre crochets), rien d'autre.
fn valid_host(host: &str) -> bool {
    let h = host.trim_start_matches('[').trim_end_matches(']');
    !h.is_empty() && h.len() <= 253 && h.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '_'))
}

impl Target {
    pub fn parse(uid: &str) -> Result<Self> {
        if let Some(rest) = uid.strip_prefix("tcp://") {
            let (host, port) = match rest.rsplit_once(':') {
                // IPv6 sans port (« ::1 ») : le dernier « : » fait partie de l'adresse
                Some((h, p)) if !h.ends_with(':') && (!h.contains(':') || h.ends_with(']')) => {
                    let port: u16 = p.parse().map_err(|_| Error::BadTarget(uid.into()))?;
                    (h, port)
                }
                _ => (rest, DEFAULT_PORT),
            };
            if !valid_host(host) || port == 0 {
                return Err(Error::BadTarget(uid.into()));
            }
            return Ok(Target::Tcp { host: host.to_string(), port });
        }
        if let Some(name) = uid.strip_prefix("spool://") {
            if !valid_queue_name(name) {
                return Err(Error::BadTarget(uid.into()));
            }
            return Ok(Target::Spool { name: name.to_string() });
        }
        Err(Error::BadTarget(uid.into()))
    }

    pub fn uid(&self) -> String {
        match self {
            Target::Tcp { host, port } => format!("tcp://{host}:{port}"),
            Target::Spool { name } => format!("spool://{name}"),
        }
    }
}

fn connect(host: &str, port: u16, timeout: Duration) -> Result<TcpStream> {
    let h = host.trim_start_matches('[').trim_end_matches(']');
    let addrs = (h, port).to_socket_addrs()?;
    let mut last: Option<std::io::Error> = None;
    for a in addrs {
        match TcpStream::connect_timeout(&a, timeout) {
            Ok(s) => {
                s.set_write_timeout(Some(timeout))?;
                s.set_read_timeout(Some(timeout))?;
                s.set_nodelay(true).ok();
                return Ok(s);
            }
            Err(e) => last = Some(e),
        }
    }
    Err(last
        .map(Error::from)
        .unwrap_or_else(|| Error::BadTarget(format!("{host}: adresse introuvable"))))
}

/// Délai de connexion : court, une imprimante joignable répond tout de suite.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(4);

/// Envoie `data` tel quel à l'imprimante. `timeout` borne l'opération complète.
pub fn write(target: &Target, data: &[u8], timeout: Duration) -> Result<()> {
    match target {
        Target::Tcp { host, port } => {
            let mut s = connect(host, *port, CONNECT_TIMEOUT.min(timeout))?;
            s.set_write_timeout(Some(timeout))?;
            s.write_all(data)?;
            s.flush()?;
            // fermeture propre : l'imprimante reçoit la fin de flux après les données
            s.shutdown(Shutdown::Write).ok();
            Ok(())
        }
        Target::Spool { name } => spool::write_raw(name, "MyLabelZebra", data),
    }
}

/// Après la première donnée reçue, la réponse est considérée complète au bout de ce silence.
const IDLE_AFTER_DATA: Duration = Duration::from_millis(400);

/// Envoie une commande (`~HS`, `~HI`, `^XA^HH^XZ`…) et renvoie la réponse.
///
/// La lecture s'arrête après un court silence suivant la première donnée, à la
/// fermeture de la connexion par l'imprimante, ou au bout de `timeout`. Une réponse
/// vide n'est pas une erreur : l'appelant juge si elle est exploitable.
pub fn query(target: &Target, cmd: &[u8], timeout: Duration) -> Result<Vec<u8>> {
    let (host, port) = match target {
        Target::Tcp { host, port } => (host, *port),
        Target::Spool { .. } => {
            return Err(Error::Unsupported(
                "lecture impossible : la file d'impression du système ne relaie pas les réponses de l'imprimante",
            ))
        }
    };
    let start = Instant::now();
    let mut s = connect(host, port, CONNECT_TIMEOUT.min(timeout))?;
    s.write_all(cmd)?;
    s.flush()?;
    let mut out = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        let elapsed = start.elapsed();
        if elapsed >= timeout {
            break;
        }
        let left = timeout - elapsed;
        let wait = if out.is_empty() { left } else { IDLE_AFTER_DATA.min(left) };
        s.set_read_timeout(Some(wait.max(Duration::from_millis(1))))?;
        match s.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => out.extend_from_slice(&buf[..n]),
            Err(e) if matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::WouldBlock) => {
                if out.is_empty() && start.elapsed() < timeout {
                    continue;
                }
                break;
            }
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) => return Err(e.into()),
        }
    }
    Ok(out)
}

/// Résultat d'un test de connexion (imprimante en ligne ?).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Ping {
    pub online: bool,
    /// durée d'établissement de la connexion
    pub ms: u64,
    /// sans connexion : `refused` (machine joignable, port fermé), `timeout` (aucune
    /// réponse : éteinte, en veille profonde ou hors du réseau), `unresolved` (nom
    /// inconnu), `error`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// Ouvre puis referme une connexion sur le port de l'imprimante, sans rien envoyer.
pub fn ping(target: &Target, timeout: Duration) -> Ping {
    let Target::Tcp { host, port } = target else {
        return Ping {
            online: false,
            ms: 0,
            reason: Some("error"),
            message: Some("file d'impression du système : état non disponible".into()),
        };
    };
    let start = Instant::now();
    let ms = |s: Instant| s.elapsed().as_millis().min(u128::from(u64::MAX)) as u64;
    match connect(host, *port, timeout) {
        Ok(s) => {
            let _ = s.shutdown(Shutdown::Both);
            Ping {
                online: true,
                ms: ms(start),
                reason: None,
                message: None,
            }
        }
        Err(e) => {
            let reason = match &e {
                Error::Timeout => "timeout",
                Error::Io(io) if io.kind() == ErrorKind::ConnectionRefused => "refused",
                Error::Io(io) if matches!(io.kind(), ErrorKind::HostUnreachable | ErrorKind::NetworkUnreachable) => "timeout",
                Error::BadTarget(_) => "unresolved",
                Error::Io(io) if io.to_string().contains("failed to lookup") || io.to_string().contains("not known") => "unresolved",
                _ => "error",
            };
            Ping {
                online: false,
                ms: ms(start),
                reason: Some(reason),
                message: Some(e.to_string()),
            }
        }
    }
}

/// Page d'accueil du serveur web de l'imprimante (port 80) : nom du modèle et langage y
/// figurent souvent (« ZTC ZT410-203dpi ZPL », « Honeywell PC43t »). 64 Kio au plus.
pub fn http_home(target: &Target, timeout: Duration) -> Result<String> {
    let Target::Tcp { host, .. } = target else {
        return Err(Error::Unsupported("file d'impression du système : pas de page web"));
    };
    let start = Instant::now();
    let mut s = connect(host, 80, CONNECT_TIMEOUT.min(timeout))?;
    let h = host.trim_start_matches('[').trim_end_matches(']');
    let host_header = if h.contains(':') { format!("[{h}]") } else { h.to_string() };
    s.write_all(format!("GET / HTTP/1.0\r\nHost: {host_header}\r\nUser-Agent: MyLabelZebra\r\nConnection: close\r\n\r\n").as_bytes())?;
    let mut out = Vec::new();
    let mut buf = [0u8; 4096];
    while out.len() < 64 * 1024 {
        let left = timeout.saturating_sub(start.elapsed());
        if left.is_zero() {
            break;
        }
        s.set_read_timeout(Some(left))?;
        match s.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => out.extend_from_slice(&buf[..n]),
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) if matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::WouldBlock) && !out.is_empty() => break,
            Err(e) => return Err(e.into()),
        }
    }
    Ok(String::from_utf8_lossy(&out).into_owned())
}

/// Imprimantes déclarées dans le système. Une liste vide n'est pas une erreur.
pub fn system_printers() -> Result<Vec<SystemPrinter>> {
    spool::list()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn parse_targets() {
        assert_eq!(
            Target::parse("tcp://192.168.1.50:9100").unwrap(),
            Target::Tcp {
                host: "192.168.1.50".into(),
                port: 9100
            }
        );
        assert_eq!(
            Target::parse("tcp://zebra.local").unwrap(),
            Target::Tcp {
                host: "zebra.local".into(),
                port: 9100
            }
        );
        assert_eq!(
            Target::parse("tcp://[fe80::1]:6101").unwrap(),
            Target::Tcp {
                host: "[fe80::1]".into(),
                port: 6101
            }
        );
        assert_eq!(
            Target::parse("tcp://fe80::1").unwrap(),
            Target::Tcp {
                host: "fe80::1".into(),
                port: 9100
            }
        );
        assert_eq!(
            Target::parse("spool://ZDesigner GK420d").unwrap(),
            Target::Spool {
                name: "ZDesigner GK420d".into()
            }
        );
        for bad in [
            "",
            "http://x",
            "tcp://",
            "tcp://a b:9100",
            "tcp://h:0",
            "tcp://h:99999",
            "spool://",
            "spool://-o",
            "spool://a\nb",
        ] {
            assert!(Target::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn uid_round_trip() {
        for uid in ["tcp://10.0.0.2:9100", "tcp://[::1]:9100", "spool://Zebra ZD421"] {
            assert_eq!(Target::parse(uid).unwrap().uid(), uid);
        }
    }

    #[test]
    fn write_sends_bytes_unchanged() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let h = thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut got = Vec::new();
            c.read_to_end(&mut got).unwrap();
            got
        });
        let zpl = "^XA^FO50,50^A0N,40,40^FDÉté 12,50 €^FS^XZ".repeat(2000);
        write(
            &Target::Tcp {
                host: "127.0.0.1".into(),
                port,
            },
            zpl.as_bytes(),
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(h.join().unwrap(), zpl.as_bytes());
    }

    #[test]
    fn query_reads_the_response() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut cmd = [0u8; 3];
            c.read_exact(&mut cmd).unwrap();
            assert_eq!(&cmd, b"~HS");
            // réponse en deux morceaux, la connexion reste ouverte (comme une imprimante)
            c.write_all(b"\x02030,0,0,1245,000,0,0,0,000,0,0,0\x03\r\n").unwrap();
            thread::sleep(Duration::from_millis(100));
            c.write_all(b"\x02000,0,0,0,0,2,4,0,00000000,1,000\x03\r\n\x021234,0\x03\r\n").unwrap();
            thread::sleep(Duration::from_secs(3));
        });
        let t0 = Instant::now();
        let r = query(
            &Target::Tcp {
                host: "127.0.0.1".into(),
                port,
            },
            b"~HS",
            Duration::from_secs(5),
        )
        .unwrap();
        let txt = String::from_utf8(r).unwrap();
        assert_eq!(txt.lines().count(), 3, "{txt:?}");
        assert!(t0.elapsed() < Duration::from_secs(2), "fin de réponse détectée au silence");
    }

    #[test]
    fn query_silent_printer_returns_empty_after_timeout() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        thread::spawn(move || {
            let (_c, _) = l.accept().unwrap();
            thread::sleep(Duration::from_secs(2));
        });
        let r = query(
            &Target::Tcp {
                host: "127.0.0.1".into(),
                port,
            },
            b"~HS",
            Duration::from_millis(500),
        )
        .unwrap();
        assert!(r.is_empty());
    }

    #[test]
    fn unreachable_printer_is_an_error() {
        // port fermé : connexion refusée
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert!(write(
            &Target::Tcp {
                host: "127.0.0.1".into(),
                port
            },
            b"^XA^XZ",
            Duration::from_secs(2)
        )
        .is_err());
    }

    #[test]
    fn spool_cannot_be_queried() {
        assert!(matches!(
            query(&Target::Spool { name: "x".into() }, b"~HS", Duration::from_secs(1)),
            Err(Error::Unsupported(_))
        ));
    }

    #[test]
    fn ping_online_refused_and_timeout() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let p = ping(
            &Target::Tcp {
                host: "127.0.0.1".into(),
                port,
            },
            Duration::from_secs(2),
        );
        assert!(p.online, "{p:?}");
        drop(l);
        let p = ping(
            &Target::Tcp {
                host: "127.0.0.1".into(),
                port,
            },
            Duration::from_secs(2),
        );
        assert_eq!((p.online, p.reason), (false, Some("refused")));
        let p = ping(
            &Target::Tcp {
                host: "nom-inexistant.invalid".into(),
                port: 9100,
            },
            Duration::from_secs(2),
        );
        assert_eq!((p.online, p.reason), (false, Some("unresolved")), "{p:?}");
        let p = ping(&Target::Spool { name: "x".into() }, Duration::from_secs(1));
        assert!(!p.online);
    }

    #[test]
    fn http_home_needs_port_80() {
        // port 80 non disponible en test : seule la cible système est vérifiée
        assert!(http_home(&Target::Spool { name: "x".into() }, Duration::from_secs(1)).is_err());
    }
}
