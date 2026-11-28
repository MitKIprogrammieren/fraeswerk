// Brücke zur Maschinensteuerung. Drei Fälle:
// - "app":    Windows-App (Tauri), Aufruf direkt in Rust
// - "server": Web-Version auf dem NUC, Aufruf über /api und WebSocket
// - "keiner": reine Webseite ohne Server, nur Schritt 1 und 2
const istApp = !!window.__TAURI_INTERNALS__;
const tauri = istApp ? await import('@tauri-apps/api/core') : null;
const tauriEreignisse = istApp ? await import('@tauri-apps/api/event') : null;

async function pruefeServer() {
  try {
    const a = await fetch('/api/info', { cache: 'no-store' });
    if (!a.ok) return null;
    const info = await a.json();
    return info.server ? info : null;
  } catch {
    return null;
  }
}
const serverInfo = istApp ? null : await pruefeServer();

export const modus = istApp ? 'app' : serverInfo ? 'server' : 'keiner';
export const inApp = istApp;
export const kannSteuern = modus !== 'keiner';
export const kannUsb = modus === 'app' || !!serverInfo?.usb;

const NAMEN = {
  maschinen_suchen: ['GET', 'suchen'],
  usb_anschluesse: ['GET', 'usb'],
  verbinden: ['POST', 'verbinden'],
  trennen: ['POST', 'trennen'],
  befehl: ['POST', 'befehl'],
  echtzeit: ['POST', 'echtzeit'],
  hochladen: ['POST', 'hochladen'],
};

async function rufe(name, args = {}) {
  if (tauri) return tauri.invoke(name, args);
  if (modus !== 'server') throw new Error('Die Maschinensteuerung braucht die Windows-App oder Fräswerk auf dem Server.');
  const [methode, pfad] = NAMEN[name];
  let antwort;
  try {
    antwort = await fetch(`/api/${pfad}`, {
      method: methode,
      headers: methode === 'POST' ? { 'Content-Type': 'application/json' } : {},
      body: methode === 'POST' ? JSON.stringify(args) : undefined,
    });
  } catch {
    throw new Error('Der Fräswerk-Server ist nicht erreichbar.');
  }
  const daten = await antwort.json().catch(() => ({}));
  if (!antwort.ok) throw new Error(daten.fehler || `Fehler ${antwort.status}`);
  return daten;
}

function hoereServer(rueckruf) {
  let warte = 1000;
  const verbinde = () => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ereignisse`);
    ws.onopen = () => { warte = 1000; };
    ws.onmessage = (e) => { try { rueckruf(JSON.parse(e.data)); } catch {} };
    ws.onclose = () => {
      rueckruf({ art: 'getrennt', grund: 'Getrennt' });
      setTimeout(verbinde, warte);
      warte = Math.min(warte * 2, 15000);
    };
  };
  verbinde();
}

export const steuerung = {
  suchen: () => rufe('maschinen_suchen'),
  usbAnschluesse: () => rufe('usb_anschluesse'),
  verbinden: (art, adresse) => rufe('verbinden', { art, adresse }),
  trennen: () => rufe('trennen'),
  befehl: (text) => rufe('befehl', { text }),
  echtzeit: (zeichen) => rufe('echtzeit', { zeichen }),
  hochladen: (name, gcode, starten) => rufe('hochladen', { name, gcode, starten }),
  speichern: (pfad, inhalt) => tauri.invoke('datei_speichern', { pfad, inhalt }),
  beiEreignis: (rueckruf) => {
    if (tauriEreignisse) return tauriEreignisse.listen('maschine', (e) => rueckruf(e.payload));
    if (modus === 'server') return hoereServer(rueckruf);
  },
};

export async function speicherDialog(vorschlag) {
  if (!tauri) return null;
  const { save } = await import('@tauri-apps/plugin-dialog');
  return save({ defaultPath: vorschlag, filters: [{ name: 'G-Code', extensions: ['nc', 'gcode'] }] });
}
