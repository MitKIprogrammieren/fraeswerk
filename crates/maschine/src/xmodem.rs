//! Datei-Upload zur Maschine.
//!
//! - `sende_klassisch`: XMODEM wie bei Smoothieware/Carvera. Block 0 enthält die
//!   MD5-Prüfsumme, danach folgen die Daten. Jeder Block beginnt mit 1 bzw. 2
//!   Längenbytes und wird mit 0x1A aufgefüllt.
//! - `sende_gerahmt`: Übertragung im Makera-Rahmenprotokoll (Z1 u. a.). Die
//!   Maschine fordert die Pakete selbst an.

use std::time::{Duration, Instant};

use super::crc::crc16;
use super::leitung::Leitung;
use super::rahmen::{self, Zerleger};

const SOH: u8 = 0x01;
const STX: u8 = 0x02;
const EOT: u8 = 0x04;
const ACK: u8 = 0x06;
const NAK: u8 = 0x15;
const CAN: u8 = 0x18;
const CRC: u8 = b'C';
const FUELL: u8 = 0x1A;

pub type Fortschritt<'a> = &'a mut dyn FnMut(usize, usize);

fn lies_byte(l: &mut dyn Leitung, warte: Duration) -> Result<Option<u8>, String> {
    let mut b = [0u8; 1];
    match l.lies(&mut b, warte) {
        Ok(0) => Ok(None),
        Ok(_) => Ok(Some(b[0])),
        Err(e) => Err(e.to_string()),
    }
}

pub fn baue_block(seq: u8, nutz: &[u8], groesse: usize, mit_crc: bool) -> Vec<u8> {
    let lang = groesse > 255;
    let mut koerper = Vec::with_capacity(groesse + 2);
    if lang {
        koerper.push((nutz.len() >> 8) as u8);
    }
    koerper.push((nutz.len() & 0xff) as u8);
    koerper.extend_from_slice(nutz);
    koerper.resize(groesse + if lang { 2 } else { 1 }, FUELL);
    let mut block = vec![if groesse == 128 { SOH } else { STX }, seq, 255 - seq];
    block.extend_from_slice(&koerper);
    if mit_crc {
        block.extend_from_slice(&crc16(&koerper).to_be_bytes());
    } else {
        block.push(koerper.iter().fold(0u8, |a, b| a.wrapping_add(*b)));
    }
    block
}

pub fn sende_klassisch(
    l: &mut dyn Leitung,
    daten: &[u8],
    md5: &str,
    groesse: usize,
    fortschritt: Fortschritt,
) -> Result<(), String> {
    // auf Startzeichen warten
    let start = Instant::now();
    let mit_crc = loop {
        if start.elapsed() > Duration::from_secs(10) {
            return Err("Die Maschine hat die Übertragung nicht angenommen".into());
        }
        match lies_byte(l, Duration::from_millis(200))? {
            Some(CRC) => break true,
            Some(NAK) => break false,
            _ => {}
        }
    };

    let bloecke: Vec<&[u8]> = std::iter::once(md5.as_bytes()).chain(daten.chunks(groesse)).collect();
    let gesamt = bloecke.len() - 1;
    for (i, nutz) in bloecke.iter().enumerate() {
        let block = baue_block((i % 256) as u8, nutz, groesse, mit_crc);
        let mut fehler = 0;
        let mut abbruch = false;
        loop {
            l.schreibe(&block).map_err(|e| e.to_string())?;
            match lies_byte(l, Duration::from_secs(10))? {
                Some(ACK) => break,
                Some(CAN) if abbruch => return Err("Die Maschine hat die Übertragung abgebrochen".into()),
                Some(CAN) => abbruch = true,
                _ => {}
            }
            fehler += 1;
            if fehler > 16 {
                let _ = l.schreibe(&[CAN, CAN]);
                return Err(format!("Block {i} wurde zu oft abgelehnt"));
            }
        }
        if i > 0 {
            fortschritt(i, gesamt);
        }
    }

    for _ in 0..16 {
        l.schreibe(&[EOT]).map_err(|e| e.to_string())?;
        if lies_byte(l, Duration::from_secs(5))? == Some(ACK) {
            return Ok(());
        }
    }
    Err("Das Übertragungsende wurde nicht bestätigt".into())
}

pub fn sende_gerahmt(
    l: &mut dyn Leitung,
    daten: &[u8],
    md5: &str,
    groesse: usize,
    fortschritt: Fortschritt,
) -> Result<(), String> {
    let sende = |l: &mut dyn Leitung, typ: u8, nutz: &[u8]| l.schreibe(&rahmen::baue(typ, nutz)).map_err(|e| e.to_string());
    let anzahl = daten.len().div_ceil(groesse).max(1);
    let paket = |seq: u32| -> Vec<u8> {
        let von = (seq as usize).saturating_sub(1) * groesse;
        let bis = (von + groesse).min(daten.len());
        let mut p = seq.to_be_bytes().to_vec();
        if von < daten.len() {
            p.extend_from_slice(&daten[von..bis]);
        }
        p
    };

    sende(l, rahmen::TYP_DATEI_MD5, md5.as_bytes())?;
    let mut letzter: (u8, Vec<u8>) = (rahmen::TYP_DATEI_MD5, md5.as_bytes().to_vec());
    let mut zerleger = Zerleger::default();
    let mut zuletzt = Instant::now();
    let mut puffer = [0u8; 4096];

    loop {
        if zuletzt.elapsed() > Duration::from_secs(10) {
            let _ = sende(l, rahmen::TYP_DATEI_ABBRUCH, &[]);
            return Err("Die Maschine antwortet nicht mehr".into());
        }
        let n = l.lies(&mut puffer, Duration::from_millis(200)).map_err(|e| e.to_string())?;
        for r in zerleger.fuettere(&puffer[..n]) {
            zuletzt = Instant::now();
            match r.typ {
                rahmen::TYP_DATEI_MD5 => {
                    sende(l, rahmen::TYP_DATEI_MD5, md5.as_bytes())?;
                    letzter = (rahmen::TYP_DATEI_MD5, md5.as_bytes().to_vec());
                }
                rahmen::TYP_DATEI_ANSICHT => {
                    let mut p = (anzahl as u32).to_be_bytes().to_vec();
                    p.extend_from_slice(&(groesse as u16).to_be_bytes());
                    sende(l, rahmen::TYP_DATEI_ANSICHT, &p)?;
                    letzter = (rahmen::TYP_DATEI_ANSICHT, p);
                }
                rahmen::TYP_DATEI_DATEN if r.daten.len() >= 4 => {
                    let seq = u32::from_be_bytes([r.daten[0], r.daten[1], r.daten[2], r.daten[3]]);
                    let p = paket(seq);
                    sende(l, rahmen::TYP_DATEI_DATEN, &p)?;
                    letzter = (rahmen::TYP_DATEI_DATEN, p);
                    fortschritt((seq as usize).min(anzahl), anzahl);
                }
                rahmen::TYP_DATEI_WIEDERHOLEN => sende(l, letzter.0, &letzter.1)?,
                rahmen::TYP_DATEI_ENDE => return Ok(()),
                rahmen::TYP_DATEI_ABBRUCH => {
                    let grund = String::from_utf8_lossy(&r.daten).trim_matches(char::from(0)).trim().to_string();
                    return Err(if grund.is_empty() || grund == "ok" {
                        "Die Maschine hat die Übertragung abgebrochen".into()
                    } else {
                        format!("Die Maschine hat abgebrochen: {grund}")
                    });
                }
                _ => {}
            }
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::io;

    /// Nachgebauter Empfänger der Maschine für die klassische Übertragung.
    struct KlassischerEmpfaenger {
        rein: VecDeque<u8>,
        groesse: usize,
        empfangen: Vec<u8>,
        md5: Option<String>,
        fertig: bool,
        stoerung_bei: Option<usize>,
        bloecke: usize,
    }

    impl Leitung for KlassischerEmpfaenger {
        fn schreibe(&mut self, d: &[u8]) -> io::Result<()> {
            if d == [EOT] {
                self.fertig = true;
                self.rein.push_back(ACK);
                return Ok(());
            }
            let lang = self.groesse > 255;
            assert_eq!(d.len(), 3 + self.groesse + if lang { 2 } else { 1 } + 2);
            let koerper = &d[3..d.len() - 2];
            let crc = u16::from_be_bytes([d[d.len() - 2], d[d.len() - 1]]);
            self.bloecke += 1;
            if Some(self.bloecke) == self.stoerung_bei || crc16(koerper) != crc {
                self.rein.push_back(NAK);
                return Ok(());
            }
            let (laenge, rest) = if lang {
                (((koerper[0] as usize) << 8) | koerper[1] as usize, &koerper[2..])
            } else {
                (koerper[0] as usize, &koerper[1..])
            };
            if d[1] == 0 && self.md5.is_none() {
                self.md5 = Some(String::from_utf8(rest[..laenge].to_vec()).unwrap());
            } else {
                self.empfangen.extend_from_slice(&rest[..laenge]);
            }
            self.rein.push_back(ACK);
            Ok(())
        }
        fn lies(&mut self, p: &mut [u8], _w: Duration) -> io::Result<usize> {
            match self.rein.pop_front() {
                Some(b) => {
                    p[0] = b;
                    Ok(1)
                }
                None => Ok(0),
            }
        }
        fn ist_usb(&self) -> bool {
            false
        }
    }

    fn testdaten(n: usize) -> Vec<u8> {
        (0..n).map(|i| (i * 7 % 251) as u8).collect()
    }

    #[test]
    fn klassisch_wlan_8k_mit_stoerung() {
        let daten = testdaten(20_000);
        let md5 = format!("{:x}", md5::compute(&daten));
        let mut e = KlassischerEmpfaenger {
            rein: VecDeque::from(vec![b'x', CRC]),
            groesse: 8192,
            empfangen: vec![],
            md5: None,
            fertig: false,
            stoerung_bei: Some(2),
            bloecke: 0,
        };
        let mut schritte = vec![];
        sende_klassisch(&mut e, &daten, &md5, 8192, &mut |a, b| schritte.push((a, b))).unwrap();
        assert!(e.fertig);
        assert_eq!(e.empfangen, daten);
        assert_eq!(e.md5.unwrap(), md5);
        assert_eq!(schritte.last(), Some(&(3, 3)));
    }

    #[test]
    fn klassisch_usb_128() {
        let daten = testdaten(1000);
        let mut e = KlassischerEmpfaenger {
            rein: VecDeque::from(vec![CRC]),
            groesse: 128,
            empfangen: vec![],
            md5: None,
            fertig: false,
            stoerung_bei: None,
            bloecke: 0,
        };
        sende_klassisch(&mut e, &daten, "abc", 128, &mut |_, _| {}).unwrap();
        assert_eq!(e.empfangen, daten);
    }

    /// Nachgebauter Empfänger für die gerahmte Übertragung.
    struct GerahmterEmpfaenger {
        rein: VecDeque<u8>,
        zerleger: Zerleger,
        pakete: usize,
        naechstes: u32,
        empfangen: Vec<u8>,
        md5: String,
        wiederholt: bool,
    }

    impl GerahmterEmpfaenger {
        fn antworte(&mut self, typ: u8, d: &[u8]) {
            self.rein.extend(rahmen::baue(typ, d));
        }
    }

    impl Leitung for GerahmterEmpfaenger {
        fn schreibe(&mut self, d: &[u8]) -> io::Result<()> {
            for r in self.zerleger.fuettere(d) {
                match r.typ {
                    rahmen::TYP_DATEI_MD5 => {
                        self.md5 = String::from_utf8(r.daten).unwrap();
                        self.antworte(rahmen::TYP_DATEI_ANSICHT, &[]);
                    }
                    rahmen::TYP_DATEI_ANSICHT => {
                        self.pakete = u32::from_be_bytes(r.daten[..4].try_into().unwrap()) as usize;
                        self.naechstes = 1;
                        self.antworte(rahmen::TYP_DATEI_DATEN, &1u32.to_be_bytes());
                    }
                    rahmen::TYP_DATEI_DATEN => {
                        let seq = u32::from_be_bytes(r.daten[..4].try_into().unwrap());
                        assert_eq!(seq, self.naechstes);
                        if seq == 2 && !self.wiederholt {
                            // einmal um Wiederholung bitten
                            self.wiederholt = true;
                            self.antworte(rahmen::TYP_DATEI_WIEDERHOLEN, &[]);
                            continue;
                        }
                        self.empfangen.extend_from_slice(&r.daten[4..]);
                        if seq as usize == self.pakete {
                            self.antworte(rahmen::TYP_DATEI_ENDE, &[]);
                        } else {
                            self.naechstes += 1;
                            let n = self.naechstes;
                            self.antworte(rahmen::TYP_INFO, b"status\n");
                            self.antworte(rahmen::TYP_DATEI_DATEN, &n.to_be_bytes());
                        }
                    }
                    _ => {}
                }
            }
            Ok(())
        }
        fn lies(&mut self, p: &mut [u8], _w: Duration) -> io::Result<usize> {
            let n = p.len().min(self.rein.len()).min(7);
            for b in p.iter_mut().take(n) {
                *b = self.rein.pop_front().unwrap();
            }
            Ok(n)
        }
        fn ist_usb(&self) -> bool {
            false
        }
    }

    #[test]
    fn gerahmt_mit_wiederholung() {
        let daten = testdaten(30_000);
        let mut e = GerahmterEmpfaenger {
            rein: VecDeque::new(),
            zerleger: Zerleger::default(),
            pakete: 0,
            naechstes: 0,
            empfangen: vec![],
            md5: String::new(),
            wiederholt: false,
        };
        let mut letzter = (0, 0);
        sende_gerahmt(&mut e, &daten, "deadbeef", 8192, &mut |a, b| letzter = (a, b)).unwrap();
        assert_eq!(e.md5, "deadbeef");
        assert_eq!(e.pakete, 4);
        assert_eq!(e.empfangen, daten);
        assert!(e.wiederholt);
        assert_eq!(letzter, (4, 4));
    }
}
