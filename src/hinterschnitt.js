// Hinterschnitt-Erkennung: Welche Bereiche erreicht ein Fräser, der nur von oben kommt?
// Für jede Rasterzelle wird ein senkrechter Strahl durch das Modell geschickt. Liegt unter
// Material noch Luft – eingeschlossen oder unter einem Überhang –, ist sie von oben nicht
// erreichbar, z. B. der Innenraum eines Kastens, dessen Öffnung zur Seite zeigt.

/** Die sechs möglichen Lagen: welche Modellachse nach oben zeigt */
export const LAGEN = [
  { name: 'Wie geladen', oben: '+Z', drehung: { x: 0, y: 0, z: 0 } },
  { name: 'Auf dem Kopf', oben: '−Z', drehung: { x: Math.PI, y: 0, z: 0 } },
  { name: 'Vorderseite oben', oben: '−Y', drehung: { x: -Math.PI / 2, y: 0, z: 0 } },
  { name: 'Rückseite oben', oben: '+Y', drehung: { x: Math.PI / 2, y: 0, z: 0 } },
  { name: 'Rechte Seite oben', oben: '+X', drehung: { x: 0, y: -Math.PI / 2, z: 0 } },
  { name: 'Linke Seite oben', oben: '−X', drehung: { x: 0, y: Math.PI / 2, z: 0 } },
];

/**
 * @param {Float32Array} ecken Dreiecke (je 9 Werte), Z zeigt nach oben
 * @param {number} raster Zellgröße in mm
 * @returns {{ volumen:number, anteil:number, zellen:Array<{x:number,y:number,oben:number,unten:number}>, raster:number }}
 *   volumen: nicht erreichbare Luft unter Material in mm³; zellen: betroffene Stellen (für die Anzeige)
 */
export function pruefe(ecken, raster = 1) {
  const n = ecken.length / 9;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < ecken.length; i += 3) {
    minX = Math.min(minX, ecken[i]); maxX = Math.max(maxX, ecken[i]);
    minY = Math.min(minY, ecken[i + 1]); maxY = Math.max(maxY, ecken[i + 1]);
    minZ = Math.min(minZ, ecken[i + 2]); maxZ = Math.max(maxZ, ecken[i + 2]);
  }
  // Raster nicht zu fein werden lassen (Rechenzeit)
  const flaeche = (maxX - minX) * (maxY - minY);
  raster = Math.max(raster, Math.sqrt(flaeche / 40000));
  const nx = Math.max(1, Math.ceil((maxX - minX) / raster));
  const ny = Math.max(1, Math.ceil((maxY - minY) / raster));

  // Dreiecke nach Rasterzeilen einsortieren, damit nicht jeder Strahl alle Dreiecke prüft
  const zeilen = Array.from({ length: ny }, () => []);
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const y0 = Math.min(ecken[o + 1], ecken[o + 4], ecken[o + 7]);
    const y1 = Math.max(ecken[o + 1], ecken[o + 4], ecken[o + 7]);
    const a = Math.max(0, Math.floor((y0 - minY) / raster - 0.5));
    const b = Math.min(ny - 1, Math.ceil((y1 - minY) / raster - 0.5));
    for (let j = a; j <= b; j++) zeilen[j].push(t);
  }

  const zellen = [];
  let volumen = 0, materialVolumen = 0;
  const treffer = [];
  for (let j = 0; j < ny; j++) {
    const py = minY + (j + 0.5) * raster;
    for (let i = 0; i < nx; i++) {
      const px = minX + (i + 0.5) * raster;
      treffer.length = 0;
      for (const t of zeilen[j]) {
        const z = strahl(ecken, t * 9, px, py);
        if (z !== null) treffer.push(z);
      }
      if (treffer.length < 2) continue;
      treffer.sort((a, b) => b - a);
      // doppelte Treffer an gemeinsamen Kanten zusammenfassen
      const z = [treffer[0]];
      for (let k = 1; k < treffer.length; k++) if (z[z.length - 1] - treffer[k] > 1e-4) z.push(treffer[k]);
      // von oben: [Eintritt, Austritt, Eintritt, Austritt, ...]
      for (let k = 0; k + 1 < z.length; k += 2) materialVolumen += (z[k] - z[k + 1]) * raster * raster;
      // Luft zwischen zwei Materialschichten – und Luft unter einem Überhang bis
      // zur Unterseite des Rohteils – erreicht ein Fräser von oben nicht.
      for (let k = 1; k < z.length; k += 2) {
        const unten = k + 1 < z.length ? z[k + 1] : minZ;
        const luft = z[k] - unten;
        if (luft < 0.05) continue;
        volumen += luft * raster * raster;
        zellen.push({ x: px, y: py, oben: z[k], unten });
      }
    }
  }
  return { volumen, anteil: materialVolumen > 0 ? volumen / materialVolumen : 0, zellen, raster };
}

/** Schnittpunkt eines senkrechten Strahls bei (px, py) mit Dreieck → z oder null */
function strahl(e, o, px, py) {
  const ax = e[o], ay = e[o + 1], az = e[o + 2];
  const bx = e[o + 3], by = e[o + 4], bz = e[o + 5];
  const cx = e[o + 6], cy = e[o + 7], cz = e[o + 8];
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(d) < 1e-12) return null; // senkrechte Fläche
  const u = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d;
  const v = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d;
  const w = 1 - u - v;
  if (u < -1e-9 || v < -1e-9 || w < -1e-9) return null;
  return u * az + v * bz + w * cz;
}
