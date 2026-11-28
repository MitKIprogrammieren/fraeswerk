//! Die beiden Sprachen der Makera-Maschinen:
//! - `Text`: klassisches Smoothieware (zeilenweise), ältere Carvera / Carvera Air
//! - `Rahmen`: neues Makera-Rahmenprotokoll, z. B. Makera Z1

use super::rahmen::{self, Zerleger};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub enum Art {
    Text,
    Rahmen,
}

/// Was aus dem Datenstrom herausgelesen wurde.
#[derive(Debug, Clone, PartialEq)]
pub enum Nachricht {
    Zeile(String),
}

pub struct Protokoll {
    pub art: Art,
    zeile: Vec<u8>,
    info_zeile: Vec<u8>,
    zerleger: Zerleger,
}

/// Sonderzeichen, die in Befehlstexten nicht vorkommen dürfen, weil die Firmware
/// sie als Echtzeitbefehle versteht.
pub fn maskiere(text: &str) -> String {
    text.replace('?', "\x02").replace('&', "\x03").replace('!', "\x04").replace('~', "\x05")
}

/// Leerzeichen in Dateinamen werden als 0x01 übertragen.
pub fn dateiname(pfad: &str) -> String {
    pfad.replace('\\', "/").replace(' ', "\x01")
}

impl Protokoll {
    pub fn neu(art: Art) -> Self {
        Self { art, zeile: Vec::new(), info_zeile: Vec::new(), zerleger: Zerleger::default() }
    }

    pub fn befehl(&self, text: &str) -> Vec<u8> {
        let text = text.replace("\r\n", "\n").replace('\r', "\n");
        match self.art {
            Art::Text => {
                let mut t = text.into_bytes();
                if t.last() != Some(&b'\n') {
                    t.push(b'\n');
                }
                t
            }
            Art::Rahmen => {
                // je Zeile ein eigener Rahmen, ohne Zeilenumbruch
                let mut aus = Vec::new();
                for z in text.split('\n').filter(|z| !z.is_empty()) {
                    aus.extend(rahmen::baue(rahmen::TYP_STEUER_MEHR, z.as_bytes()));
                }
                aus
            }
        }
    }

    pub fn echtzeit(&self, zeichen: u8) -> Vec<u8> {
        match self.art {
            Art::Text => vec![zeichen],
            Art::Rahmen => rahmen::baue(rahmen::TYP_STEUER_EINZEL, &[zeichen]),
        }
    }

    /// Befehl, der eine Dateiübertragung einleitet (upload/download).
    pub fn datei_befehl(&self, text: &str) -> Vec<u8> {
        let mut t = text.as_bytes().to_vec();
        if t.last() != Some(&b'\n') {
            t.push(b'\n');
        }
        match self.art {
            Art::Text => t,
            Art::Rahmen => rahmen::baue(rahmen::TYP_DATEI_START, &t),
        }
    }

    pub fn fuettere(&mut self, bytes: &[u8]) -> Vec<Nachricht> {
        let mut aus = Vec::new();
        match self.art {
            Art::Text => {
                for &b in bytes {
                    match b {
                        b'\n' => {
                            let z = String::from_utf8_lossy(&self.zeile).trim().to_string();
                            self.zeile.clear();
                            if !z.is_empty() {
                                aus.push(Nachricht::Zeile(z));
                            }
                        }
                        b'\r' | 0x04 | 0x16 => {}
                        _ => {
                            self.zeile.push(b);
                            // Statusantworten kommen ohne Zeilenumbruch
                            if b == b'>' && self.zeile.first() == Some(&b'<') {
                                let z = String::from_utf8_lossy(&self.zeile).to_string();
                                self.zeile.clear();
                                aus.push(Nachricht::Zeile(z));
                            }
                        }
                    }
                }
            }
            Art::Rahmen => {
                for r in self.zerleger.fuettere(bytes) {
                    match r.typ {
                        rahmen::TYP_INFO => {
                            for &b in &r.daten {
                                if b == b'\n' {
                                    let z = String::from_utf8_lossy(&self.info_zeile).trim().to_string();
                                    self.info_zeile.clear();
                                    if !z.is_empty() {
                                        aus.push(Nachricht::Zeile(z));
                                    }
                                } else {
                                    self.info_zeile.push(b);
                                }
                            }
                        }
                        rahmen::TYP_STATUS | rahmen::TYP_DIAGNOSE | rahmen::TYP_LADE_INFO => {
                            let t = String::from_utf8_lossy(&r.daten);
                            for z in t.split('\n').map(str::trim).filter(|z| !z.is_empty()) {
                                aus.push(Nachricht::Zeile(z.to_string()));
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        aus
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_zeilen_und_status() {
        let mut p = Protokoll::neu(Art::Text);
        let aus = p.fuettere(b"ok\r\n<Idle|MPos:0,0,0>ver");
        assert_eq!(aus, vec![Nachricht::Zeile("ok".into()), Nachricht::Zeile("<Idle|MPos:0,0,0>".into())]);
        assert_eq!(p.fuettere(b"sion 1.0\n"), vec![Nachricht::Zeile("version 1.0".into())]);
    }

    #[test]
    fn rahmen_befehl_je_zeile() {
        let p = Protokoll::neu(Art::Rahmen);
        let b = p.befehl("G0X1\nG0Y2\n");
        let mut z = Zerleger::default();
        let r = z.fuettere(&b);
        assert_eq!(r.len(), 2);
        assert_eq!(r[1].daten, b"G0Y2");
    }

    #[test]
    fn rahmen_info_wird_zu_zeilen() {
        let mut p = Protokoll::neu(Art::Rahmen);
        let mut strom = rahmen::baue(rahmen::TYP_INFO, b"o");
        strom.extend(rahmen::baue(rahmen::TYP_INFO, b"k\nfertig\n"));
        strom.extend(rahmen::baue(rahmen::TYP_STATUS, b"<Run|P:1,2,3>"));
        let aus = p.fuettere(&strom);
        assert_eq!(aus.len(), 3);
        assert_eq!(aus[0], Nachricht::Zeile("ok".into()));
        assert_eq!(aus[2], Nachricht::Zeile("<Run|P:1,2,3>".into()));
    }

    #[test]
    fn maskieren() {
        assert_eq!(maskiere("a?b!"), "a\x02b\x04");
        assert_eq!(dateiname("/sd/gcodes/mein teil.nc"), "/sd/gcodes/mein\x01teil.nc");
    }
}
