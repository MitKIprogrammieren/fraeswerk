//! Verbindung zu Makera-Maschinen (Carvera, Carvera Air, Z1).
//!
//! Ein eigener Hintergrund-Thread besitzt die Leitung, fragt regelmäßig den
//! Status ab und führt Aufträge aus der Oberfläche aus.

pub mod crc;
pub mod leitung;
pub mod protokoll;
pub mod rahmen;
pub mod status;
pub mod suche;
pub mod xmodem;

use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use leitung::Leitung;
use protokoll::{dateiname, maskiere, Art, Nachricht, Protokoll};
use status::Status;

pub enum Auftrag {
    Befehl(String),
    Echtzeit(u8),
    Hochladen { pfad: String, daten: Vec<u8>, starten: bool },
    Trennen,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "art", rename_all = "kebab-case")]
pub enum Ereignis {
    Verbunden { protokoll: Art, usb: bool },
    Getrennt { grund: String },
    Status(Status),
    Meldung { text: String },
    Upload { fertig: usize, gesamt: usize },
    UploadFertig { pfad: String, gestartet: bool },
    Fehler { text: String },
}

pub struct Maschine {
    tx: Sender<Auftrag>,
    pub protokoll: Art,
}

impl Maschine {
    pub fn verbinde<F>(mut leitung: Box<dyn Leitung>, melde: F) -> Result<Self, String>
    where
        F: Fn(Ereignis) + Send + 'static,
    {
        let art = erkenne(leitung.as_mut())?;
        let (tx, rx) = mpsc::channel();
        melde(Ereignis::Verbunden { protokoll: art, usb: leitung.ist_usb() });
        thread::spawn(move || arbeite(leitung, art, rx, melde));
        Ok(Self { tx, protokoll: art })
    }

    pub fn sende(&self, a: Auftrag) -> Result<(), String> {
        self.tx.send(a).map_err(|_| "Keine Verbindung zur Maschine".to_string())
    }
}

impl Drop for Maschine {
    fn drop(&mut self) {
        let _ = self.tx.send(Auftrag::Trennen);
    }
}

/// Schickt `echo echo`: Antwortet die Maschine im Klartext, spricht sie
/// Smoothieware-Text, sonst das Makera-Rahmenprotokoll.
fn erkenne(l: &mut dyn Leitung) -> Result<Art, String> {
    let mut puffer = [0u8; 256];
    // Reste verwerfen
    while l.lies(&mut puffer, Duration::from_millis(30)).map_err(|e| e.to_string())? > 0 {}
    for _ in 0..3 {
        l.schreibe(b"echo echo\n").map_err(|e| e.to_string())?;
        let ende = Instant::now() + Duration::from_millis(300);
        let mut gesehen = Vec::new();
        while Instant::now() < ende {
            let n = l.lies(&mut puffer, Duration::from_millis(50)).map_err(|e| e.to_string())?;
            gesehen.extend_from_slice(&puffer[..n]);
            if gesehen.windows(4).any(|w| w == b"echo") {
                return Ok(Art::Text);
            }
        }
    }
    Ok(Art::Rahmen)
}

fn arbeite<F: Fn(Ereignis)>(mut l: Box<dyn Leitung>, art: Art, rx: Receiver<Auftrag>, melde: F) {
    let mut p = Protokoll::neu(art);
    let mut puffer = [0u8; 4096];
    let mut letzte_abfrage = Instant::now() - Duration::from_secs(5);
    let mut abstand = Duration::from_millis(1000);
    let grund;

    // Uhrzeit setzen, damit Dateien auf der Maschine ein richtiges Datum bekommen
    if let Ok(t) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        let _ = l.schreibe(&p.befehl(&format!("time {}", t.as_secs())));
    }

    'haupt: loop {
        loop {
            match rx.try_recv() {
                Ok(Auftrag::Trennen) => {
                    grund = "Getrennt".to_string();
                    break 'haupt;
                }
                Ok(Auftrag::Befehl(t)) => {
                    if let Err(e) = l.schreibe(&p.befehl(&t)) {
                        grund = e.to_string();
                        break 'haupt;
                    }
                }
                Ok(Auftrag::Echtzeit(z)) => {
                    if let Err(e) = l.schreibe(&p.echtzeit(z)) {
                        grund = e.to_string();
                        break 'haupt;
                    }
                }
                Ok(Auftrag::Hochladen { pfad, daten, starten }) => {
                    match lade_hoch(l.as_mut(), &p, &pfad, &daten, &melde) {
                        Ok(()) => {
                            if starten {
                                let _ = l.schreibe(&p.befehl(&maskiere(&format!("play {}", dateiname(&pfad)))));
                            }
                            melde(Ereignis::UploadFertig { pfad, gestartet: starten });
                        }
                        Err(e) => melde(Ereignis::Fehler { text: format!("Hochladen fehlgeschlagen: {e}") }),
                    }
                    p = Protokoll::neu(art);
                }
                Err(mpsc::TryRecvError::Empty) => break,
                Err(mpsc::TryRecvError::Disconnected) => {
                    grund = "Getrennt".to_string();
                    break 'haupt;
                }
            }
        }

        if letzte_abfrage.elapsed() >= abstand {
            letzte_abfrage = Instant::now();
            if let Err(e) = l.schreibe(&p.echtzeit(b'?')) {
                grund = e.to_string();
                break;
            }
        }

        match l.lies(&mut puffer, Duration::from_millis(40)) {
            Ok(n) => {
                for Nachricht::Zeile(z) in p.fuettere(&puffer[..n]) {
                    if let Some(st) = status::lies(&z).filter(|_| status::ist_status(&z)) {
                        abstand = match st.zustand.as_str() {
                            "Run" | "Home" | "Tool" => Duration::from_millis(300),
                            "Idle" => Duration::from_millis(1000),
                            _ => Duration::from_millis(600),
                        };
                        melde(Ereignis::Status(st));
                    } else if z != "ok" {
                        melde(Ereignis::Meldung { text: z });
                    }
                }
            }
            Err(e) => {
                grund = e.to_string();
                break;
            }
        }
    }
    melde(Ereignis::Getrennt { grund });
}

fn lade_hoch<F: Fn(Ereignis)>(
    l: &mut dyn Leitung,
    p: &Protokoll,
    pfad: &str,
    daten: &[u8],
    melde: &F,
) -> Result<(), String> {
    if !pfad.starts_with("/sd/gcodes/") {
        return Err("Ungültiger Zielpfad".into());
    }
    // Leitung beruhigen
    let mut puffer = [0u8; 1024];
    let ende = Instant::now() + Duration::from_millis(250);
    while Instant::now() < ende {
        l.lies(&mut puffer, Duration::from_millis(50)).map_err(|e| e.to_string())?;
    }
    let md5 = format!("{:x}", md5::compute(daten));
    let groesse = if l.ist_usb() { 128 } else { 8192 };
    l.schreibe(&p.datei_befehl(&maskiere(&format!("upload {}", dateiname(pfad))))).map_err(|e| e.to_string())?;
    let mut fortschritt = |fertig: usize, gesamt: usize| melde(Ereignis::Upload { fertig, gesamt });
    match p.art {
        Art::Text => xmodem::sende_klassisch(l, daten, &md5, groesse, &mut fortschritt),
        Art::Rahmen => xmodem::sende_gerahmt(l, daten, &md5, groesse, &mut fortschritt),
    }
}

/// Erlaubte Dateinamen für die Maschine: keine Pfadteile, Endung .nc
pub fn zielpfad(name: &str) -> String {
    let sauber: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' })
        .collect();
    let stamm = sauber.trim_matches('.').trim_end_matches(".nc");
    let stamm = if stamm.is_empty() { "fraeswerk" } else { stamm };
    format!("/sd/gcodes/{stamm}.nc")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zielpfade() {
        assert_eq!(zielpfad("Schild Holz"), "/sd/gcodes/Schild_Holz.nc");
        assert_eq!(zielpfad("../böse.nc"), "/sd/gcodes/_b_se.nc");
        assert_eq!(zielpfad(""), "/sd/gcodes/fraeswerk.nc");
    }
}

#[cfg(test)]
mod simulation {
    //! Ende-zu-Ende-Test mit einer nachgebauten Carvera (Text-Protokoll) über echtes TCP.
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    #[test]
    fn verbinden_status_hochladen_starten() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let empfangen = Arc::new(Mutex::new((Vec::<u8>::new(), Vec::<String>::new())));
        let e2 = empfangen.clone();
        thread::spawn(move || {
            let (mut s, _) = server.accept().unwrap();
            let mut zeile = Vec::new();
            let mut upload = false;
            let mut b = [0u8; 9000];
            let mut puffer = Vec::new();
            loop {
                let n = match s.read(&mut b) { Ok(0) | Err(_) => return, Ok(n) => n };
                if upload {
                    puffer.extend_from_slice(&b[..n]);
                    while !puffer.is_empty() {
                        if puffer[0] == EOT_T { s.write_all(&[0x06]).unwrap(); puffer.clear(); upload = false; break; }
                        let blk = 3 + 8194 + 2;
                        if puffer.len() < blk { break; }
                        let block: Vec<u8> = puffer.drain(..blk).collect();
                        if block[1] != 0 {
                            let l = ((block[3] as usize) << 8) | block[4] as usize;
                            e2.lock().unwrap().0.extend_from_slice(&block[5..5 + l]);
                        }
                        s.write_all(&[0x06]).unwrap();
                    }
                    continue;
                }
                for &c in &b[..n] {
                    if c == b'?' { s.write_all(b"<Idle|MPos:1.0,2.0,3.0|WPos:0,0,0>").unwrap(); continue; }
                    if c != b'\n' { zeile.push(c); continue; }
                    let t = String::from_utf8_lossy(&zeile).to_string();
                    zeile.clear();
                    e2.lock().unwrap().1.push(t.clone());
                    if t == "echo echo" { s.write_all(b"echo: echo\n").unwrap(); }
                    if t.starts_with("upload ") { upload = true; s.write_all(b"C").unwrap(); }
                }
            }
        });
        const EOT_T: u8 = 0x04;

        let ereignisse = Arc::new(Mutex::new(Vec::<Ereignis>::new()));
        let e3 = ereignisse.clone();
        let l = leitung::Wlan::verbinde("127.0.0.1", port).unwrap();
        let m = Maschine::verbinde(Box::new(l), move |e| e3.lock().unwrap().push(e)).unwrap();
        assert_eq!(m.protokoll, Art::Text);
        let gcode = "G21\nG90\n".repeat(3000).into_bytes();
        m.sende(Auftrag::Hochladen { pfad: "/sd/gcodes/test teil.nc".into(), daten: gcode.clone(), starten: true }).unwrap();
        let start = Instant::now();
        loop {
            thread::sleep(Duration::from_millis(50));
            let fertig = ereignisse.lock().unwrap().iter().any(|e| matches!(e, Ereignis::UploadFertig { .. }));
            if fertig { break; }
            assert!(start.elapsed() < Duration::from_secs(10), "Upload hängt: {:?}", ereignisse.lock().unwrap());
        }
        thread::sleep(Duration::from_millis(300));
        let (daten, zeilen) = empfangen.lock().unwrap().clone();
        assert_eq!(daten, gcode);
        assert!(zeilen.iter().any(|z| z == "upload /sd/gcodes/test\x01teil.nc"));
        assert!(zeilen.iter().any(|z| z == "play /sd/gcodes/test\x01teil.nc"));
        assert!(ereignisse.lock().unwrap().iter().any(|e| matches!(e, Ereignis::Status(s) if s.maschinen_pos == vec![1.0, 2.0, 3.0])));
    }
}
