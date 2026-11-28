//! Auswertung der Statuszeile `<Idle|MPos:..|WPos:..|F:..|S:..|P:..>`.

use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Status {
    /// Idle, Run, Hold, Alarm, Home, Sleep, Tool, Pause …
    pub zustand: String,
    pub maschinen_pos: Vec<f64>,
    pub werkstueck_pos: Vec<f64>,
    /// aktueller, Soll-Vorschub, Faktor %
    pub vorschub: Vec<f64>,
    /// aktuelle, Soll-Drehzahl, Faktor %
    pub spindel: Vec<f64>,
    /// Werkzeugnummer, Längenversatz
    pub werkzeug: Vec<f64>,
    /// Zeilen, Prozent, Sekunden – nur während ein Auftrag läuft
    pub fortschritt: Vec<f64>,
    pub halt: Vec<f64>,
}

pub fn ist_status(zeile: &str) -> bool {
    let z = zeile.trim();
    z.starts_with('<') && z.contains('>')
}

pub fn lies(zeile: &str) -> Option<Status> {
    let z = zeile.trim();
    let start = z.find('<')?;
    let ende = z[start..].find('>')? + start;
    let inhalt = &z[start + 1..ende];
    let mut st = Status::default();
    for (i, teil) in inhalt.split('|').enumerate() {
        if i == 0 {
            st.zustand = teil.to_string();
            continue;
        }
        let Some((schluessel, wert)) = teil.split_once(':') else { continue };
        let zahlen: Vec<f64> = wert.split(',').filter_map(|v| v.trim().parse().ok()).collect();
        match schluessel {
            "MPos" => st.maschinen_pos = zahlen,
            "WPos" => st.werkstueck_pos = zahlen,
            "F" => st.vorschub = zahlen,
            "S" => st.spindel = zahlen,
            "T" => st.werkzeug = zahlen,
            "P" => st.fortschritt = zahlen,
            "H" => st.halt = zahlen,
            _ => {}
        }
    }
    Some(st)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leerlauf() {
        let s = lies("<Idle|MPos:-10.0,-5.5,-1.0,0.0,0.0|WPos:1.0,2.0,3.0,0.0,0.0|F:0.0,3000.0,100.0|S:0.0,0.0,100.0,0,25.3|T:1,-14.2>").unwrap();
        assert_eq!(s.zustand, "Idle");
        assert_eq!(s.maschinen_pos[1], -5.5);
        assert_eq!(s.werkstueck_pos, vec![1.0, 2.0, 3.0, 0.0, 0.0]);
        assert_eq!(s.werkzeug[0], 1.0);
        assert!(s.fortschritt.is_empty());
    }

    #[test]
    fn laeuft_mit_fortschritt() {
        let s = lies("<Run|MPos:0,0,0|WPos:0,0,0|P:1200,42,315>\n").unwrap();
        assert_eq!(s.zustand, "Run");
        assert_eq!(s.fortschritt, vec![1200.0, 42.0, 315.0]);
    }

    #[test]
    fn keine_statuszeile() {
        assert!(lies("ok").is_none());
        assert!(!ist_status("ok"));
    }
}
