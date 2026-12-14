//! File d'impression du système, en mode brut (les données vont à l'imprimante sans pilote
//! de rendu : indispensable pour du ZPL).

pub use imp::{list, write_raw};

#[cfg(unix)]
mod imp {
    use crate::{Error, Result, SystemPrinter};
    use std::io::Write;
    use std::process::{Command, Stdio};

    fn run(cmd: &str, args: &[&str]) -> Option<String> {
        let out = Command::new(cmd).args(args).env("LC_ALL", "C").output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    }

    /// Noms des files CUPS (`lpstat -e`, sinon `lpstat -a`) ; CUPS absent : liste vide.
    pub fn list() -> Result<Vec<SystemPrinter>> {
        let names: Vec<String> = match run("lpstat", &["-e"]) {
            Some(s) => s.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect(),
            None => run("lpstat", &["-a"])
                .unwrap_or_default()
                .lines()
                .filter_map(|l| l.split_whitespace().next())
                .map(String::from)
                .collect(),
        };
        let default = run("lpstat", &["-d"]).and_then(|s| s.rsplit_once(':').map(|(_, n)| n.trim().to_string()));
        Ok(names
            .into_iter()
            .map(|name| SystemPrinter {
                is_default: default.as_deref() == Some(name.as_str()),
                uid: format!("spool://{name}"),
                name,
            })
            .collect())
    }

    pub fn write_raw(name: &str, title: &str, data: &[u8]) -> Result<()> {
        let mut child = Command::new("lp")
            .args(["-d", name, "-t", title, "-o", "raw", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| Error::System(format!("lp introuvable : {e}")))?;
        child.stdin.take().expect("stdin").write_all(data)?;
        let out = child.wait_with_output()?;
        if out.status.success() {
            Ok(())
        } else {
            Err(Error::System(String::from_utf8_lossy(&out.stderr).trim().to_string()))
        }
    }
}

#[cfg(windows)]
mod imp {
    use crate::{Error, Result, SystemPrinter};
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_INSUFFICIENT_BUFFER};
    use windows_sys::Win32::Graphics::Printing::{
        ClosePrinter, EndDocPrinter, EndPagePrinter, EnumPrintersW, GetDefaultPrinterW, OpenPrinterW, StartDocPrinterW, StartPagePrinter, WritePrinter,
        DOC_INFO_1W, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_4W,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn from_wide(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        let mut n = 0;
        while *p.add(n) != 0 {
            n += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
    }

    fn last_error(what: &str) -> Error {
        Error::System(format!("{what} : {}", std::io::Error::last_os_error()))
    }

    fn default_printer() -> Option<String> {
        unsafe {
            let mut len = 0u32;
            GetDefaultPrinterW(null_mut(), &mut len);
            if len == 0 {
                return None;
            }
            let mut buf = vec![0u16; len as usize];
            (GetDefaultPrinterW(buf.as_mut_ptr(), &mut len) != 0).then(|| from_wide(buf.as_ptr()))
        }
    }

    pub fn list() -> Result<Vec<SystemPrinter>> {
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        unsafe {
            let (mut needed, mut count) = (0u32, 0u32);
            EnumPrintersW(flags, null(), 4, null_mut(), 0, &mut needed, &mut count);
            if needed == 0 {
                return Ok(Vec::new());
            }
            // tampon aligné pour PRINTER_INFO_4W (pointeurs)
            let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
            if EnumPrintersW(flags, null(), 4, buf.as_mut_ptr().cast(), needed, &mut needed, &mut count) == 0 {
                if GetLastError() == ERROR_INSUFFICIENT_BUFFER {
                    return Err(Error::System("liste des imprimantes modifiée pendant la lecture, réessayez".into()));
                }
                return Err(last_error("EnumPrinters"));
            }
            let infos = std::slice::from_raw_parts(buf.as_ptr() as *const PRINTER_INFO_4W, count as usize);
            let def = default_printer();
            Ok(infos
                .iter()
                .map(|i| from_wide(i.pPrinterName))
                .filter(|n| !n.is_empty())
                .map(|name| SystemPrinter {
                    is_default: def.as_deref() == Some(name.as_str()),
                    uid: format!("spool://{name}"),
                    name,
                })
                .collect())
        }
    }

    struct Handle(*mut core::ffi::c_void);
    impl Drop for Handle {
        fn drop(&mut self) {
            unsafe {
                ClosePrinter(self.0 as _);
            }
        }
    }

    pub fn write_raw(name: &str, title: &str, data: &[u8]) -> Result<()> {
        let wname = wide(name);
        let wtitle = wide(title);
        let wtype = wide("RAW");
        unsafe {
            let mut h = std::mem::zeroed();
            if OpenPrinterW(wname.as_ptr(), &mut h, null()) == 0 {
                return Err(last_error("OpenPrinter"));
            }
            let h = Handle(h as _);
            let doc = DOC_INFO_1W {
                pDocName: wtitle.as_ptr() as _,
                pOutputFile: null_mut(),
                pDatatype: wtype.as_ptr() as _,
            };
            if StartDocPrinterW(h.0 as _, 1, &doc) == 0 {
                return Err(last_error("StartDocPrinter"));
            }
            let res = (|| {
                if StartPagePrinter(h.0 as _) == 0 {
                    return Err(last_error("StartPagePrinter"));
                }
                let mut off = 0usize;
                while off < data.len() {
                    let chunk = &data[off..data.len().min(off + (1 << 20))];
                    let mut written = 0u32;
                    if WritePrinter(h.0 as _, chunk.as_ptr().cast(), chunk.len() as u32, &mut written) == 0 || written == 0 {
                        return Err(last_error("WritePrinter"));
                    }
                    off += written as usize;
                }
                if EndPagePrinter(h.0 as _) == 0 {
                    return Err(last_error("EndPagePrinter"));
                }
                Ok(())
            })();
            EndDocPrinter(h.0 as _);
            res
        }
    }
}
