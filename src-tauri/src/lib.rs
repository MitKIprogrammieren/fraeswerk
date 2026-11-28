use fraeswerk_maschine as maschine;

use std::sync::Mutex;
use std::time::Duration;

use maschine::leitung::{Leitung, Usb, Wlan};
use maschine::suche::Gefunden;
use maschine::{Auftrag, Ereignis, Maschine};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
struct Zustand {
    maschine: Mutex<Option<Maschine>>,
}

fn melder(app: AppHandle) -> impl Fn(Ereignis) + Send + 'static {
    move |e: Ereignis| {
        let _ = app.emit("maschine", e);
    }
}

fn mit_maschine<T>(z: &State<Zustand>, f: impl FnOnce(&Maschine) -> Result<T, String>) -> Result<T, String> {
    let m = z.maschine.lock().map_err(|_| "Interner Fehler".to_string())?;
    match m.as_ref() {
        Some(m) => f(m),
        None => Err("Keine Maschine verbunden".into()),
    }
}

#[tauri::command]
async fn maschinen_suchen() -> Result<Vec<Gefunden>, String> {
    tauri::async_runtime::spawn_blocking(|| maschine::suche::suche(Duration::from_secs(4)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn usb_anschluesse() -> Vec<String> {
    Usb::anschluesse()
}

#[tauri::command]
async fn verbinden(app: AppHandle, art: String, adresse: String) -> Result<String, String> {
    // eine evtl. bestehende Verbindung zuerst sauber beenden
    let alt = app.state::<Zustand>().maschine.lock().map_err(|_| "Interner Fehler".to_string())?.take();
    drop(alt);
    let melde = melder(app.clone());
    let neu = tauri::async_runtime::spawn_blocking(move || -> Result<Maschine, String> {
        let leitung: Box<dyn Leitung> = if art == "usb" {
            Box::new(Usb::verbinde(&adresse).map_err(|e| e.to_string())?)
        } else {
            let (ip, port) = match adresse.split_once(':') {
                Some((ip, p)) => (ip.to_string(), p.parse().unwrap_or(2222)),
                None => (adresse.clone(), 2222),
            };
            Box::new(Wlan::verbinde(ip.trim(), port).map_err(|e| format!("Verbindung zu {ip} fehlgeschlagen: {e}"))?)
        };
        Maschine::verbinde(leitung, melde)
    })
    .await
    .map_err(|e| e.to_string())??;
    let art = format!("{:?}", neu.protokoll);
    let z = app.state::<Zustand>();
    *z.maschine.lock().map_err(|_| "Interner Fehler".to_string())? = Some(neu);
    Ok(art)
}

#[tauri::command]
fn trennen(z: State<Zustand>) -> Result<(), String> {
    let alt = z.maschine.lock().map_err(|_| "Interner Fehler".to_string())?.take();
    drop(alt);
    Ok(())
}

#[tauri::command]
fn befehl(z: State<Zustand>, text: String) -> Result<(), String> {
    mit_maschine(&z, |m| m.sende(Auftrag::Befehl(text)))
}

#[tauri::command]
fn echtzeit(z: State<Zustand>, zeichen: String) -> Result<(), String> {
    let b = match zeichen.as_str() {
        "pause" => b'!',
        "weiter" => b'~',
        "reset" => 0x18,
        "status" => b'?',
        _ => return Err("Unbekannter Echtzeitbefehl".into()),
    };
    mit_maschine(&z, |m| m.sende(Auftrag::Echtzeit(b)))
}

#[tauri::command]
fn hochladen(z: State<Zustand>, name: String, gcode: String, starten: bool) -> Result<String, String> {
    let pfad = maschine::zielpfad(&name);
    let daten = gcode.replace("\r\n", "\n").into_bytes();
    mit_maschine(&z, |m| m.sende(Auftrag::Hochladen { pfad: pfad.clone(), daten, starten }))?;
    Ok(pfad)
}

#[tauri::command]
fn datei_speichern(pfad: String, inhalt: String) -> Result<(), String> {
    std::fs::write(&pfad, inhalt).map_err(|e| format!("Speichern fehlgeschlagen: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Zustand::default())
        .invoke_handler(tauri::generate_handler![
            maschinen_suchen,
            usb_anschluesse,
            verbinden,
            trennen,
            befehl,
            echtzeit,
            hochladen,
            datei_speichern
        ])
        .run(tauri::generate_context!())
        .expect("Fräswerk konnte nicht gestartet werden");
}
