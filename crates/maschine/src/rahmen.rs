//! Makera-Rahmenprotokoll (neuere Firmware, z. B. Z1 und neuere Carvera Air).
//!
//! Aufbau (Big Endian):
//!   Kopf 0x8668 (2) | Länge (2) | Typ (1) | Nutzdaten (N) | CRC (2) | Ende 0x55AA (2)
//! Länge = 1 + N + 2, CRC über Länge + Typ + Nutzdaten.

use super::crc::crc16;

pub const KOPF: u16 = 0x8668;
pub const ENDE: u16 = 0x55AA;
pub const MAX_LAENGE: usize = 8200;

pub const TYP_STEUER_EINZEL: u8 = 0xA1;
pub const TYP_STEUER_MEHR: u8 = 0xA2;
pub const TYP_DATEI_START: u8 = 0xB0;
pub const TYP_DATEI_MD5: u8 = 0xB1;
pub const TYP_DATEI_ANSICHT: u8 = 0xB2;
pub const TYP_DATEI_DATEN: u8 = 0xB3;
pub const TYP_DATEI_ENDE: u8 = 0xB4;
pub const TYP_DATEI_ABBRUCH: u8 = 0xB5;
pub const TYP_DATEI_WIEDERHOLEN: u8 = 0xB6;
pub const TYP_STATUS: u8 = 0x81;
pub const TYP_DIAGNOSE: u8 = 0x82;
pub const TYP_LADE_INFO: u8 = 0x83;
pub const TYP_LADE_FERTIG: u8 = 0x84;
pub const TYP_LADE_FEHLER: u8 = 0x85;
pub const TYP_INFO: u8 = 0x90;

pub fn baue(typ: u8, nutzdaten: &[u8]) -> Vec<u8> {
    let laenge = (1 + nutzdaten.len() + 2) as u16;
    let mut koerper = Vec::with_capacity(3 + nutzdaten.len());
    koerper.extend_from_slice(&laenge.to_be_bytes());
    koerper.push(typ);
    koerper.extend_from_slice(nutzdaten);
    let crc = crc16(&koerper);
    let mut aus = Vec::with_capacity(koerper.len() + 6);
    aus.extend_from_slice(&KOPF.to_be_bytes());
    aus.extend_from_slice(&koerper);
    aus.extend_from_slice(&crc.to_be_bytes());
    aus.extend_from_slice(&ENDE.to_be_bytes());
    aus
}

#[derive(Debug, Clone, PartialEq)]
pub struct Rahmen {
    pub typ: u8,
    pub daten: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Zustand {
    Kopf,
    Laenge,
    Daten,
    Ende,
}

/// Zerlegt einen Bytestrom in Rahmen. Fehlerhafte Rahmen werden verworfen.
#[derive(Debug)]
pub struct Zerleger {
    zustand: Zustand,
    kopf: [u8; 2],
    ende: [u8; 2],
    paket: Vec<u8>,
    noch: usize,
}

impl Default for Zerleger {
    fn default() -> Self {
        Self { zustand: Zustand::Kopf, kopf: [0; 2], ende: [0; 2], paket: Vec::new(), noch: 2 }
    }
}

impl Zerleger {
    pub fn fuettere(&mut self, bytes: &[u8]) -> Vec<Rahmen> {
        let mut aus = Vec::new();
        for &b in bytes {
            if let Some(r) = self.byte(b) {
                aus.push(r);
            }
        }
        aus
    }

    fn byte(&mut self, b: u8) -> Option<Rahmen> {
        match self.zustand {
            Zustand::Kopf => {
                self.kopf = [self.kopf[1], b];
                if u16::from_be_bytes(self.kopf) == KOPF {
                    self.zustand = Zustand::Laenge;
                    self.noch = 2;
                    self.paket.clear();
                }
                None
            }
            Zustand::Laenge => {
                self.paket.push(b);
                self.noch -= 1;
                if self.noch == 0 {
                    let l = ((self.paket[0] as usize) << 8) | self.paket[1] as usize;
                    if (3..=MAX_LAENGE).contains(&l) {
                        self.zustand = Zustand::Daten;
                        self.noch = l;
                    } else {
                        self.zuruecksetzen();
                    }
                }
                None
            }
            Zustand::Daten => {
                self.paket.push(b);
                self.noch -= 1;
                if self.noch == 0 {
                    self.zustand = Zustand::Ende;
                    self.noch = 2;
                }
                None
            }
            Zustand::Ende => {
                self.ende = [self.ende[1], b];
                self.noch -= 1;
                if self.noch != 0 {
                    return None;
                }
                let ok = u16::from_be_bytes(self.ende) == ENDE;
                let paket = std::mem::take(&mut self.paket);
                self.zuruecksetzen();
                if !ok {
                    return None;
                }
                pruefe(&paket)
            }
        }
    }

    fn zuruecksetzen(&mut self) {
        self.zustand = Zustand::Kopf;
        self.kopf = [0; 2];
        self.ende = [0; 2];
        self.paket.clear();
        self.noch = 2;
    }
}

/// Prüft Länge|Typ|Daten|CRC und liefert den Rahmen.
fn pruefe(paket: &[u8]) -> Option<Rahmen> {
    if paket.len() < 5 {
        return None;
    }
    let n = paket.len();
    let erhalten = ((paket[n - 2] as u16) << 8) | paket[n - 1] as u16;
    if crc16(&paket[..n - 2]) != erhalten {
        return None;
    }
    Some(Rahmen { typ: paket[2], daten: paket[3..n - 2].to_vec() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hin_und_zurueck() {
        let r = baue(TYP_STEUER_MEHR, b"version");
        let mut z = Zerleger::default();
        let aus = z.fuettere(&r);
        assert_eq!(aus, vec![Rahmen { typ: TYP_STEUER_MEHR, daten: b"version".to_vec() }]);
    }

    #[test]
    fn mit_muell_davor_und_in_stuecken() {
        let mut strom = vec![0x00, 0x86, 0x12, 0xff];
        strom.extend(baue(TYP_STATUS, b"<Idle|MPos:0,0,0>"));
        strom.extend(baue(TYP_INFO, b"ok\n"));
        let mut z = Zerleger::default();
        let mut aus = Vec::new();
        for stueck in strom.chunks(3) {
            aus.extend(z.fuettere(stueck));
        }
        assert_eq!(aus.len(), 2);
        assert_eq!(aus[0].typ, TYP_STATUS);
        assert_eq!(aus[1].daten, b"ok\n");
    }

    #[test]
    fn falsche_pruefsumme_wird_verworfen() {
        let mut r = baue(TYP_INFO, b"hallo");
        let i = r.len() - 4;
        r[i] ^= 0xff;
        let mut z = Zerleger::default();
        assert!(z.fuettere(&r).is_empty());
        // danach geht es normal weiter
        assert_eq!(z.fuettere(&baue(TYP_INFO, b"x")).len(), 1);
    }
}
