// Liest den erzeugten G-Code für Vorschau, Simulation und Zeitschätzung.
// Koordinaten: X0/Y0 = vordere linke Rohteilecke, Z0 = Rohteiloberkante.

const EILGANG = 3000; // mm/min, für die Zeitschätzung

const OP_NAMEN = {
  level: 'Oberfläche planen',
  rough: 'Schruppen',
  contour: 'Schlichten',
  outline: 'Ausschneiden',
  area: 'Fläche',
  pocket: 'Tasche',
  drill: 'Bohren',
  trace: 'Kontur',
};

export function lies(gcode) {
  const punkte = [0, 0, 5];
  const eilgang = [];
  const zeiten = [0];
  const abschnittVon = []; // Abschnitt je Segment
  const abschnitte = [];
  let x = 0, y = 0, z = 5, f = 1000, modus = 0, zeit = 0, werkzeug = 0;
  const grenzen = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  let schnitte = 0;
  let aktuell = -1;

  const neuerAbschnitt = (art) => {
    abschnitte.push({
      art,
      name: OP_NAMEN[art] ?? art,
      werkzeug,
      von: eilgang.length,
      bis: eilgang.length,
      dauer: 0,
      ebenen: [],
    });
    aktuell = abschnitte.length - 1;
  };

  for (const roh of gcode.split(/\r?\n/)) {
    const start = roh.match(/;\s*starting (\w+) op/i);
    if (start) { neuerAbschnitt(start[1].toLowerCase()); continue; }
    const zeile = roh.replace(/;.*$/, '').replace(/\(.*?\)/g, '').trim().toUpperCase();
    if (!zeile) continue;
    const woerter = zeile.match(/[A-Z][-+]?[0-9]*\.?[0-9]+/g);
    if (!woerter) continue;
    let nx = x, ny = y, nz = z, bewegung = false;
    for (const w of woerter) {
      const b = w[0];
      const v = parseFloat(w.slice(1));
      if (b === 'G' && [0, 1, 2, 3].includes(v)) modus = v;
      else if (b === 'X') { nx = v; bewegung = true; }
      else if (b === 'Y') { ny = v; bewegung = true; }
      else if (b === 'Z') { nz = v; bewegung = true; }
      else if (b === 'F') f = v;
      else if (b === 'T') {
        werkzeug = v;
        if (aktuell >= 0 && abschnitte[aktuell].von === eilgang.length) abschnitte[aktuell].werkzeug = v;
      }
    }
    if (!bewegung) continue;
    const strecke = Math.hypot(nx - x, ny - y, nz - z);
    if (strecke === 0) continue;
    if (aktuell < 0) neuerAbschnitt('start');
    const schnell = modus === 0;
    const dauer = (strecke / (schnell ? EILGANG : Math.max(f, 1))) * 60;
    zeit += dauer;
    punkte.push(nx, ny, nz);
    eilgang.push(schnell ? 1 : 0);
    zeiten.push(zeit);
    abschnittVon.push(aktuell);
    const ab = abschnitte[aktuell];
    ab.bis = eilgang.length;
    ab.dauer += dauer;
    if (!schnell) {
      schnitte++;
      // neue Ebene, wenn auf einer anderen Höhe waagerecht geschnitten wird
      if (Math.abs(nz - z) < 1e-6) {
        const letzte = ab.ebenen[ab.ebenen.length - 1];
        if (!letzte || Math.abs(letzte.z - nz) > 1e-3) ab.ebenen.push({ z: nz, segment: eilgang.length - 1 });
      }
      for (let i = 0; i < 3; i++) {
        const v = [nx, ny, nz][i];
        grenzen.min[i] = Math.min(grenzen.min[i], v);
        grenzen.max[i] = Math.max(grenzen.max[i], v);
      }
    }
    x = nx; y = ny; z = nz;
  }

  // Abschnitte ohne Bewegung weglassen
  const sichtbar = abschnitte.filter((a) => a.bis > a.von && a.art !== 'start');

  return {
    punkte: new Float32Array(punkte),
    eilgang: new Uint8Array(eilgang),
    zeiten: new Float32Array(zeiten),
    abschnittVon: Int16Array.from(abschnittVon),
    abschnitte: abschnitte.map((a, i) => ({ ...a, index: i, sichtbar: sichtbar.includes(a) })),
    dauer: zeit,
    schnitte,
    grenzen,
  };
}

export function dauerText(sek) {
  sek = Math.round(sek);
  const h = Math.floor(sek / 3600);
  const m = Math.floor((sek % 3600) / 60);
  const s = sek % 60;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${s.toString().padStart(2, '0')} s`;
  return `${s} s`;
}

export function uhr(sek) {
  sek = Math.max(0, Math.round(sek));
  const h = Math.floor(sek / 3600);
  const m = Math.floor((sek % 3600) / 60).toString();
  const s = (sek % 60).toString().padStart(2, '0');
  return h > 0 ? `${h}:${m.padStart(2, '0')}:${s}` : `${m}:${s}`;
}
