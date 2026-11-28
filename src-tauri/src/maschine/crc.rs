//! CRC-16/CCITT (XMODEM-Variante, Startwert 0).
//! Wird sowohl für XMODEM-Blöcke als auch für die Makera-Rahmen verwendet.

pub fn crc16(daten: &[u8]) -> u16 {
    let mut crc: u16 = 0;
    for &b in daten {
        crc ^= (b as u16) << 8;
        for _ in 0..8 {
            if crc & 0x8000 != 0 {
                crc = (crc << 1) ^ 0x1021;
            } else {
                crc <<= 1;
            }
        }
    }
    crc
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bekannter_pruefwert() {
        // Standard-Prüfwert für CRC-16/XMODEM
        assert_eq!(crc16(b"123456789"), 0x31C3);
    }

    #[test]
    fn leer_ist_null() {
        assert_eq!(crc16(&[]), 0);
    }
}
