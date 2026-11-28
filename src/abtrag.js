// Materialabtrag als Höhenfeld (2,5D) und Kollisionsprüfung.
// Koordinaten wie im G-Code: X0/Y0 vordere linke Rohteilecke, Z0 Oberkante, Rohteil bis -Höhe.
// Wird im Hintergrund-Worker (ganzer Ablauf) und in der Oberfläche (Vor-/Zurückspulen) benutzt.

const MAX_ZELLEN = 160000;

export function neuesFeld(rohteil, zelle = 0.5) {
  zelle = Math.max(zelle, Math.sqrt((rohteil.x * rohteil.y) / MAX_ZELLEN));
  const nx = Math.max(2, Math.ceil(rohteil.x / zelle) + 1);
  const ny = Math.max(2, Math.ceil(rohteil.y / zelle) + 1);
  return { nx, ny, zelle, x: rohteil.x, y: rohteil.y, z: rohteil.z, h: new Float32Array(nx * ny) };
}

/** Zellen unter dem Fräser mit Höhenversatz der Spitze (Kugelfräser: gerundet) */
export function profil(werkzeug, zelle, radius = werkzeug.d / 2, flach = werkzeug.typ !== 'ballmill') {
  const r = Math.max(radius, zelle * 0.5);
  const n = Math.ceil(r / zelle);
  const aus = [];
  for (let j = -n; j <= n; j++) {
    for (let i = -n; i <= n; i++) {
      const d = Math.hypot(i * zelle, j * zelle);
      if (d > r + 1e-9) continue;
      const dz = flach ? 0 : r - Math.sqrt(Math.max(0, r * r - d * d));
      aus.push(i, j, dz);
    }
  }
  return new Float32Array(aus);
}

function stempeln(f, p, x, y, z) {
  const ci = Math.round(x / f.zelle), cj = Math.round(y / f.zelle);
  const h = f.h;
  for (let k = 0; k < p.length; k += 3) {
    const i = ci + p[k], j = cj + p[k + 1];
    if (i < 0 || j < 0 || i >= f.nx || j >= f.ny) continue;
    const tz = z + p[k + 2];
    const o = j * f.nx + i;
    if (h[o] > tz) h[o] = tz;
  }
}

/** höchste Materialstelle unter einem Kreis-Profil, relativ zu z */
function hoechstes(f, p, x, y) {
  const ci = Math.round(x / f.zelle), cj = Math.round(y / f.zelle);
  let max = -Infinity;
  for (let k = 0; k < p.length; k += 3) {
    const i = ci + p[k], j = cj + p[k + 1];
    if (i < 0 || j < 0 || i >= f.nx || j >= f.ny) continue;
    const v = f.h[j * f.nx + i];
    if (v > max) max = v;
  }
  return max;
}

/** Segmente [von, bis) der Bahn abfahren und Material abtragen (ohne Prüfung) */
export function fahre(f, bahn, profile, von, bis) {
  const { punkte, abschnittVon } = bahn;
  const schritt = f.zelle * 0.7;
  for (let s = von; s < bis; s++) {
    const p = profile[abschnittVon[s]];
    if (!p || bahn.eilgang[s]) continue;
    const o = s * 3;
    const x0 = punkte[o], y0 = punkte[o + 1], z0 = punkte[o + 2];
    const x1 = punkte[o + 3], y1 = punkte[o + 4], z1 = punkte[o + 5];
    if (z0 > 0 && z1 > 0) continue;
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / schritt));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      stempeln(f, p, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t);
    }
  }
}

/**
 * Ganzer Ablauf mit Kollisionsprüfung und Zwischenständen fürs Spulen.
 * @param werkzeuge Map Abschnitt-Index → { d, typ, schneide, ausspannung, halter, name }
 */
export function simuliere(bahn, rohteil, werkzeuge, zwischenstaende = 40) {
  const f = neuesFeld(rohteil);
  const schritt = f.zelle * 0.7;
  const { punkte, eilgang, abschnittVon } = bahn;
  const n = eilgang.length;
  const profile = {}, schaefte = {}, halter = {};
  for (const [ab, w] of Object.entries(werkzeuge)) {
    profile[ab] = profil(w, f.zelle);
    schaefte[ab] = profil(w, f.zelle, w.d / 2, true);
    halter[ab] = profil(w, f.zelle, Math.max(w.halter, w.d) / 2, true);
  }

  const kollisionen = [];
  const offen = {}; // art → laufendes Ereignis (zusammenfassen)
  const zaehler = {};
  const melde = (art, s, x, y, z, tiefe) => {
    const e = offen[art];
    if (e && s - e.bisSegment <= 2) {
      e.bisSegment = s;
      e.tiefe = Math.max(e.tiefe, tiefe);
      return;
    }
    if ((zaehler[art] = (zaehler[art] ?? 0) + 1) > 400) return;
    const neu = { art, segment: s, bisSegment: s, abschnitt: abschnittVon[s], x, y, z, tiefe };
    kollisionen.push(neu);
    offen[art] = neu;
  };

  const stand = [];
  const alle = Math.max(1, Math.ceil(n / zwischenstaende));
  const sichere = (s) => {
    const q = new Uint16Array(f.h.length);
    for (let i = 0; i < q.length; i++) q[i] = Math.min(65535, Math.max(0, Math.round(-f.h[i] * 100)));
    stand.push({ segment: s, hoehen: q });
  };

  let tiefsterBett = 0;
  for (let s = 0; s < n; s++) {
    if (s % alle === 0) sichere(s);
    const ab = abschnittVon[s];
    const w = werkzeuge[ab];
    if (!w) continue;
    const o = s * 3;
    const x0 = punkte[o], y0 = punkte[o + 1], z0 = punkte[o + 2];
    const x1 = punkte[o + 3], y1 = punkte[o + 4], z1 = punkte[o + 5];
    if (z0 > 0.05 && z1 > 0.05) continue; // ganz über dem Rohteil
    const k = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0, z1 - z0) / schritt));
    for (let i = 1; i <= k; i++) {
      const t = i / k;
      const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, z = z0 + (z1 - z0) * t;
      if (eilgang[s]) {
        if (z < 0) {
          const h = hoechstes(f, profile[ab], x, y);
          if (h > z + 0.1) melde('eilgang', s, x, y, z, h - z);
        }
        continue;
      }
      // Schneide zu kurz: Material über der Schneide direkt unter dem Fräser
      if (z + w.schneide < 0) {
        const h = hoechstes(f, schaefte[ab], x, y);
        if (h > z + w.schneide + 0.05) melde('schneide', s, x, y, z, h - (z + w.schneide));
      }
      // Spannzange / Halter streift das Material
      if (z + w.ausspannung < 0) {
        const h = hoechstes(f, halter[ab], x, y);
        if (h > z + w.ausspannung + 0.05) melde('spannzange', s, x, y, z, h - (z + w.ausspannung));
      }
      if (z < -f.z - 0.05) tiefsterBett = Math.min(tiefsterBett, z + f.z);
      stempeln(f, profile[ab], x, y, z);
    }
  }
  sichere(n);
  return {
    feld: { nx: f.nx, ny: f.ny, zelle: f.zelle, x: f.x, y: f.y, z: f.z },
    stand,
    kollisionen,
    bett: tiefsterBett < 0 ? -tiefsterBett : 0,
  };
}

/** Feld aus einem Zwischenstand wiederherstellen */
export function ladeStand(f, stand) {
  const q = stand.hoehen;
  for (let i = 0; i < q.length; i++) f.h[i] = -q[i] / 100;
}

export const KOLLISIONS_TEXT = {
  spannzange: 'Spannzange trifft das Werkstück',
  schneide: 'Fräser taucht tiefer ein als seine Schneide lang ist',
  eilgang: 'Eilgang fährt durch Material',
};
