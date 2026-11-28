// Liest den erzeugten G-Code für Vorschau, Simulation und Zeitschätzung.
// Koordinaten: X0/Y0 = vordere linke Rohteilecke, Z0 = Rohteiloberkante.

const EILGANG = 3000; // mm/min, für die Zeitschätzung

export function lies(gcode) {
  const punkte = [0, 0, 5];
  const eilgang = [];
  const zeiten = [0];
  let x = 0, y = 0, z = 5, f = 1000, modus = 0, zeit = 0;
  const grenzen = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  let schnitte = 0;

  for (const roh of gcode.split(/\r?\n/)) {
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
    }
    if (!bewegung) continue;
    const strecke = Math.hypot(nx - x, ny - y, nz - z);
    if (strecke === 0) continue;
    const schnell = modus === 0;
    zeit += (strecke / (schnell ? EILGANG : Math.max(f, 1))) * 60;
    punkte.push(nx, ny, nz);
    eilgang.push(schnell ? 1 : 0);
    zeiten.push(zeit);
    if (!schnell) {
      schnitte++;
      for (let i = 0; i < 3; i++) {
        const v = [nx, ny, nz][i];
        grenzen.min[i] = Math.min(grenzen.min[i], v);
        grenzen.max[i] = Math.max(grenzen.max[i], v);
      }
    }
    x = nx; y = ny; z = nz;
  }

  return {
    punkte: new Float32Array(punkte),
    eilgang: new Uint8Array(eilgang),
    zeiten: new Float32Array(zeiten),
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
