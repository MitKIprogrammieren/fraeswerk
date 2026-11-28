//! Übertragungsweg zur Maschine: WLAN (TCP Port 2222) oder USB (seriell).

use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

pub trait Leitung: Send {
    fn schreibe(&mut self, daten: &[u8]) -> io::Result<()>;
    /// Liest höchstens `puffer.len()` Bytes. Gibt 0 zurück, wenn innerhalb
    /// von `warte` nichts ankommt.
    fn lies(&mut self, puffer: &mut [u8], warte: Duration) -> io::Result<usize>;
    fn ist_usb(&self) -> bool;
}

pub struct Wlan {
    strom: TcpStream,
}

impl Wlan {
    pub fn verbinde(ip: &str, port: u16) -> io::Result<Self> {
        let adresse: SocketAddr = format!("{ip}:{port}")
            .parse()
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "Ungültige IP-Adresse"))?;
        let strom = TcpStream::connect_timeout(&adresse, Duration::from_secs(4))?;
        strom.set_nodelay(true)?;
        Ok(Self { strom })
    }
}

impl Leitung for Wlan {
    fn schreibe(&mut self, daten: &[u8]) -> io::Result<()> {
        self.strom.write_all(daten)?;
        self.strom.flush()
    }

    fn lies(&mut self, puffer: &mut [u8], warte: Duration) -> io::Result<usize> {
        self.strom.set_read_timeout(Some(warte.max(Duration::from_millis(1))))?;
        match self.strom.read(puffer) {
            Ok(0) => Err(io::Error::new(io::ErrorKind::ConnectionAborted, "Maschine hat die Verbindung getrennt")),
            Ok(n) => Ok(n),
            Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => Ok(0),
            Err(e) => Err(e),
        }
    }

    fn ist_usb(&self) -> bool {
        false
    }
}

#[cfg(feature = "usb")]
pub struct Usb {
    port: Box<dyn serialport::SerialPort>,
}

#[cfg(feature = "usb")]
impl Usb {
    pub fn verbinde(name: &str) -> io::Result<Self> {
        let port = serialport::new(name, 115_200)
            .timeout(Duration::from_millis(50))
            .open()
            .map_err(|e| io::Error::other(format!("USB-Anschluss {name} lässt sich nicht öffnen: {e}")))?;
        Ok(Self { port })
    }

    pub fn anschluesse() -> Vec<String> {
        serialport::available_ports()
            .map(|l| l.into_iter().map(|p| p.port_name).collect())
            .unwrap_or_default()
    }
}

#[cfg(feature = "usb")]
impl Leitung for Usb {
    fn schreibe(&mut self, daten: &[u8]) -> io::Result<()> {
        self.port.write_all(daten)?;
        self.port.flush()
    }

    fn lies(&mut self, puffer: &mut [u8], warte: Duration) -> io::Result<usize> {
        self.port
            .set_timeout(warte.max(Duration::from_millis(1)))
            .map_err(|e| io::Error::other(e.to_string()))?;
        match self.port.read(puffer) {
            Ok(n) => Ok(n),
            Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => Ok(0),
            Err(e) => Err(e),
        }
    }

    fn ist_usb(&self) -> bool {
        true
    }
}
