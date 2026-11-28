//! Fräswerk als Werk auf dem Server: liefert die Weboberfläche aus und
//! übernimmt die Verbindung zur Maschine, weil der Browser selbst weder
//! TCP-Verbindungen aufbauen noch im Netz suchen darf.
//!
//! Umgebung: PORT (Standard 8071), FRAESWERK_SEITE (Ordner der Oberfläche, Standard ./dist)

use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{header::HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use fraeswerk_maschine as maschine;
use maschine::leitung::{Leitung, Wlan};
use maschine::{Auftrag, Ereignis, Maschine};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::broadcast;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::set_header::SetResponseHeaderLayer;

struct Werk {
    maschine: Mutex<Option<Maschine>>,
    funk: broadcast::Sender<String>,
    /// zuletzt bekannte Verbindung und Status, damit neue Browserfenster sofort Bescheid wissen
    verbindung: Mutex<Option<String>>,
    status: Mutex<Option<String>>,
}

type Zustand = Arc<Werk>;

struct Fehler(StatusCode, String);

impl IntoResponse for Fehler {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "fehler": self.1 }))).into_response()
    }
}

fn fehler(text: impl Into<String>) -> Fehler {
    Fehler(StatusCode::BAD_REQUEST, text.into())
}

type Ergebnis<T> = Result<Json<T>, Fehler>;

fn mit_maschine(w: &Werk, f: impl FnOnce(&Maschine) -> Result<(), String>) -> Ergebnis<serde_json::Value> {
    let m = w.maschine.lock().map_err(|_| fehler("Interner Fehler"))?;
    match m.as_ref() {
        Some(m) => f(m).map(|_| Json(json!({ "ok": true }))).map_err(fehler),
        None => Err(fehler("Keine Maschine verbunden")),
    }
}

fn melder(w: Zustand) -> impl Fn(Ereignis) + Send + 'static {
    move |e: Ereignis| {
        let Ok(text) = serde_json::to_string(&e) else { return };
        match &e {
            Ereignis::Verbunden { .. } => *w.verbindung.lock().unwrap() = Some(text.clone()),
            Ereignis::Getrennt { .. } => {
                *w.verbindung.lock().unwrap() = None;
                *w.status.lock().unwrap() = None;
            }
            Ereignis::Status(_) => *w.status.lock().unwrap() = Some(text.clone()),
            _ => {}
        }
        let _ = w.funk.send(text);
    }
}

async fn info() -> Json<serde_json::Value> {
    Json(json!({ "server": true, "version": env!("CARGO_PKG_VERSION"), "usb": cfg!(feature = "usb") }))
}

async fn suchen() -> Ergebnis<Vec<maschine::suche::Gefunden>> {
    tokio::task::spawn_blocking(|| maschine::suche::suche(Duration::from_secs(4)))
        .await
        .map_err(|e| fehler(e.to_string()))?
        .map(Json)
        .map_err(fehler)
}

async fn usb() -> Json<Vec<String>> {
    #[cfg(feature = "usb")]
    return Json(maschine::leitung::Usb::anschluesse());
    #[cfg(not(feature = "usb"))]
    Json(vec![])
}

#[derive(Deserialize)]
struct Verbinden {
    art: String,
    adresse: String,
}

async fn verbinden(State(w): State<Zustand>, Json(a): Json<Verbinden>) -> Ergebnis<serde_json::Value> {
    if a.art == "usb" && !cfg!(feature = "usb") {
        return Err(fehler("USB wird von der Web-Version nicht unterstützt. Bitte WLAN nehmen."));
    }
    let alt = w.maschine.lock().map_err(|_| fehler("Interner Fehler"))?.take();
    drop(alt);
    let melde = melder(w.clone());
    let neu = tokio::task::spawn_blocking(move || -> Result<Maschine, String> {
        let leitung: Box<dyn Leitung> = if a.art == "usb" {
            #[cfg(feature = "usb")]
            {
                Box::new(maschine::leitung::Usb::verbinde(&a.adresse).map_err(|e| e.to_string())?)
            }
            #[cfg(not(feature = "usb"))]
            return Err("USB wird von der Web-Version nicht unterstützt. Bitte WLAN nehmen.".into());
        } else {
            let (ip, port) = match a.adresse.split_once(':') {
                Some((ip, p)) => (ip.trim().to_string(), p.trim().parse().unwrap_or(2222)),
                None => (a.adresse.trim().to_string(), 2222),
            };
            Box::new(Wlan::verbinde(&ip, port).map_err(|e| format!("Verbindung zu {ip} fehlgeschlagen: {e}"))?)
        };
        Maschine::verbinde(leitung, melde)
    })
    .await
    .map_err(|e| fehler(e.to_string()))?
    .map_err(fehler)?;
    let protokoll = format!("{:?}", neu.protokoll);
    *w.maschine.lock().map_err(|_| fehler("Interner Fehler"))? = Some(neu);
    Ok(Json(json!({ "protokoll": protokoll })))
}

async fn trennen(State(w): State<Zustand>) -> Ergebnis<serde_json::Value> {
    let alt = w.maschine.lock().map_err(|_| fehler("Interner Fehler"))?.take();
    drop(alt);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct Befehl {
    text: String,
}

async fn befehl(State(w): State<Zustand>, Json(b): Json<Befehl>) -> Ergebnis<serde_json::Value> {
    mit_maschine(&w, |m| m.sende(Auftrag::Befehl(b.text)))
}

#[derive(Deserialize)]
struct Echtzeit {
    zeichen: String,
}

async fn echtzeit(State(w): State<Zustand>, Json(e): Json<Echtzeit>) -> Ergebnis<serde_json::Value> {
    let b = match e.zeichen.as_str() {
        "pause" => b'!',
        "weiter" => b'~',
        "reset" => 0x18,
        "status" => b'?',
        _ => return Err(fehler("Unbekannter Echtzeitbefehl")),
    };
    mit_maschine(&w, |m| m.sende(Auftrag::Echtzeit(b)))
}

#[derive(Deserialize)]
struct Hochladen {
    name: String,
    gcode: String,
    starten: bool,
}

async fn hochladen(State(w): State<Zustand>, Json(h): Json<Hochladen>) -> Ergebnis<serde_json::Value> {
    let pfad = maschine::zielpfad(&h.name);
    let daten = h.gcode.replace("\r\n", "\n").into_bytes();
    let p = pfad.clone();
    let _ = mit_maschine(&w, move |m| m.sende(Auftrag::Hochladen { pfad: p, daten, starten: h.starten }))?;
    Ok(Json(json!({ "pfad": pfad })))
}

async fn ereignisse(ws: WebSocketUpgrade, State(w): State<Zustand>) -> Response {
    ws.on_upgrade(move |sock| sende_ereignisse(sock, w))
}

async fn sende_ereignisse(mut sock: WebSocket, w: Zustand) {
    let mut rx = w.funk.subscribe();
    let anfang: Vec<String> = [w.verbindung.lock().unwrap().clone(), w.status.lock().unwrap().clone()]
        .into_iter()
        .flatten()
        .collect();
    for t in anfang {
        if sock.send(Message::Text(t.into())).await.is_err() {
            return;
        }
    }
    loop {
        tokio::select! {
            nachricht = rx.recv() => match nachricht {
                Ok(t) => if sock.send(Message::Text(t.into())).await.is_err() { return },
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => return,
            },
            eingang = sock.recv() => match eingang {
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return,
                _ => {}
            },
        }
    }
}

#[tokio::main]
async fn main() {
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8071);
    // Gesundheitsprüfung für Docker: `fraeswerk-server gesund`
    if std::env::args().nth(1).as_deref() == Some("gesund") {
        let ok = std::net::TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(2)).is_ok();
        std::process::exit(if ok { 0 } else { 1 });
    }
    let seite = std::env::var("FRAESWERK_SEITE").unwrap_or_else(|_| "dist".into());
    let (funk, _) = broadcast::channel(512);
    let werk = Arc::new(Werk { maschine: Mutex::new(None), funk, verbindung: Mutex::new(None), status: Mutex::new(None) });

    let api = Router::new()
        .route("/info", get(info))
        .route("/suchen", get(suchen))
        .route("/usb", get(usb))
        .route("/verbinden", post(verbinden))
        .route("/trennen", post(trennen))
        .route("/befehl", post(befehl))
        .route("/echtzeit", post(echtzeit))
        .route("/hochladen", post(hochladen))
        .route("/ereignisse", get(ereignisse))
        .layer(DefaultBodyLimit::max(128 * 1024 * 1024))
        .with_state(werk);

    let dateien = ServeDir::new(&seite).fallback(ServeFile::new(format!("{seite}/index.html")));
    let mut app = Router::new().nest("/api", api).fallback_service(dateien);
    // Der CAM-Kern nutzt SharedArrayBuffer, wenn die Seite "cross-origin isolated" ist
    // (nur über HTTPS oder localhost). FRAESWERK_OHNE_ISOLATION=1 schaltet das ab (für Tests).
    if std::env::var_os("FRAESWERK_OHNE_ISOLATION").is_none() {
        app = app
            .layer(SetResponseHeaderLayer::overriding(
                HeaderName::from_static("cross-origin-opener-policy"),
                HeaderValue::from_static("same-origin"),
            ))
            .layer(SetResponseHeaderLayer::overriding(
                HeaderName::from_static("cross-origin-embedder-policy"),
                HeaderValue::from_static("require-corp"),
            ));
    }

    let adresse = SocketAddr::from(([0, 0, 0, 0], port));
    let hoerer = tokio::net::TcpListener::bind(adresse).await.expect("Port belegt");
    println!("Fräswerk läuft auf http://{adresse} (Oberfläche aus {seite})");
    axum::serve(hoerer, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("Serverfehler");
}
