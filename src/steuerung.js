// Brücke zum Rust-Teil (Maschinenverbindung).
const tauri = window.__TAURI_INTERNALS__ ? await import('@tauri-apps/api/core') : null;
const ereignisse = window.__TAURI_INTERNALS__ ? await import('@tauri-apps/api/event') : null;

export const inApp = !!tauri;

async function rufe(name, args) {
  if (!tauri) throw new Error('Die Maschinensteuerung geht nur in der Windows-App, nicht im Browser.');
  return tauri.invoke(name, args);
}

export const steuerung = {
  suchen: () => rufe('maschinen_suchen'),
  usbAnschluesse: () => rufe('usb_anschluesse'),
  verbinden: (art, adresse) => rufe('verbinden', { art, adresse }),
  trennen: () => rufe('trennen'),
  befehl: (text) => rufe('befehl', { text }),
  echtzeit: (zeichen) => rufe('echtzeit', { zeichen }),
  hochladen: (name, gcode, starten) => rufe('hochladen', { name, gcode, starten }),
  speichern: (pfad, inhalt) => rufe('datei_speichern', { pfad, inhalt }),
  beiEreignis: (rueckruf) => ereignisse?.listen('maschine', (e) => rueckruf(e.payload)),
};

export async function speicherDialog(vorschlag) {
  if (!tauri) return null;
  const { save } = await import('@tauri-apps/plugin-dialog');
  return save({ defaultPath: vorschlag, filters: [{ name: 'G-Code', extensions: ['nc', 'gcode'] }] });
}
