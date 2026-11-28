//! Maschinen im WLAN finden. Makera-Maschinen senden regelmäßig
//! `name,ip,port` als UDP-Rundruf an Port 3333.

use std::collections::BTreeMap;
use std::net::UdpSocket;
use std::time::{Duration, Instant};

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq, PartialOrd, Ord)]
pub struct Gefunden {
    pub name: String,
    pub ip: String,
    pub port: u16,
    pub belegt: bool,
}

pub fn lies_meldung(text: &str) -> Option<Gefunden> {
    let mut teile = text.trim().split(',');
    let name = teile.next()?.trim().to_string();
    let ip = teile.next()?.trim().to_string();
    let port = teile.next()?.trim().parse().ok()?;
    // viertes Feld (falls vorhanden): 1 = gerade mit einem anderen Programm verbunden
    let belegt = teile.next().map(|b| b.trim() == "1").unwrap_or(false);
    if name.is_empty() || ip.parse::<std::net::Ipv4Addr>().is_err() {
        return None;
    }
    Some(Gefunden { name, ip, port, belegt })
}

pub fn suche(dauer: Duration) -> Result<Vec<Gefunden>, String> {
    let sock = UdpSocket::bind("0.0.0.0:3333")
        .map_err(|e| format!("Port 3333 ist belegt oder gesperrt ({e}). Ist noch Makera Studio offen?"))?;
    sock.set_read_timeout(Some(Duration::from_millis(250))).map_err(|e| e.to_string())?;
    let mut gefunden = BTreeMap::new();
    let start = Instant::now();
    let mut puffer = [0u8; 512];
    while start.elapsed() < dauer {
        if let Ok((n, _)) = sock.recv_from(&mut puffer) {
            if let Some(g) = lies_meldung(&String::from_utf8_lossy(&puffer[..n])) {
                gefunden.insert(g.ip.clone(), g);
            }
        }
    }
    Ok(gefunden.into_values().collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meldung() {
        let g = lies_meldung("Carvera_01234,192.168.1.40,2222,0").unwrap();
        assert_eq!(g.name, "Carvera_01234");
        assert_eq!(g.port, 2222);
        assert!(!g.belegt);
        assert!(lies_meldung("quatsch").is_none());
        assert!(lies_meldung("Z1,keine-ip,2222").is_none());
    }
}
