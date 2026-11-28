// Fräser und Materialien. Die Schnittwerte sind vorsichtige Startwerte für
// zweischneidige Fräser auf Makera-Maschinen und werden nach Durchmesser skaliert.

export const WERKZEUGE = [
  { id: 1, name: 'Schaftfräser 3,175 mm', typ: 'endmill', d: 3.175, schneide: 12 },
  { id: 2, name: 'Kugelfräser 3,175 mm', typ: 'ballmill', d: 3.175, schneide: 12 },
  { id: 3, name: 'Schaftfräser 2 mm', typ: 'endmill', d: 2, schneide: 8 },
  { id: 4, name: 'Kugelfräser 1,5 mm', typ: 'ballmill', d: 1.5, schneide: 6 },
  { id: 5, name: 'Schaftfräser 1 mm', typ: 'endmill', d: 1, schneide: 4 },
  { id: 6, name: 'Schaftfräser 6 mm', typ: 'endmill', d: 6, schneide: 20 },
];

// Werte für einen 3,175-mm-Fräser: Drehzahl, Vorschub mm/min, Eintauchen mm/min, Zustellung mm
export const MATERIALIEN = {
  weichholz: { name: 'Weichholz (Kiefer, Fichte)', drehzahl: 12000, vorschub: 1500, eintauchen: 400, zustellung: 1.5 },
  hartholz: { name: 'Hartholz (Buche, Eiche)', drehzahl: 12000, vorschub: 1000, eintauchen: 300, zustellung: 1.0 },
  mdf: { name: 'MDF / Sperrholz', drehzahl: 12000, vorschub: 1200, eintauchen: 350, zustellung: 1.5 },
  acryl: { name: 'Acryl (PMMA)', drehzahl: 12000, vorschub: 900, eintauchen: 250, zustellung: 0.8 },
  kunststoff: { name: 'Kunststoff (POM, HDPE)', drehzahl: 10000, vorschub: 1000, eintauchen: 300, zustellung: 1.0 },
  aluminium: { name: 'Aluminium', drehzahl: 10000, vorschub: 400, eintauchen: 100, zustellung: 0.25 },
  messing: { name: 'Messing', drehzahl: 10000, vorschub: 350, eintauchen: 100, zustellung: 0.2 },
  platine: { name: 'Leiterplatte (FR4)', drehzahl: 12000, vorschub: 500, eintauchen: 150, zustellung: 0.3 },
};

// Schnell / Normal / Fein: seitliche Zustellung als Anteil vom Durchmesser
export const QUALITAET = [
  { name: 'Schnell', grob: 0.5, fein: 0.25, beideRichtungen: false },
  { name: 'Normal', grob: 0.4, fein: 0.15, beideRichtungen: false },
  { name: 'Fein', grob: 0.35, fein: 0.08, beideRichtungen: true },
];

export function werkzeug(id) {
  return WERKZEUGE.find((w) => w.id === Number(id)) ?? WERKZEUGE[0];
}

/** Schnittwerte für Material, Fräser und Maschine */
export function schnittwerte(materialSchluessel, wz, maxDrehzahl) {
  const m = MATERIALIEN[materialSchluessel];
  const f = wz.d / 3.175;
  const faktorVorschub = Math.min(Math.max(f, 0.35), 1.6);
  return {
    drehzahl: Math.min(m.drehzahl, maxDrehzahl),
    vorschub: Math.round(m.vorschub * faktorVorschub),
    eintauchen: Math.round(m.eintauchen * faktorVorschub),
    zustellung: Math.round(m.zustellung * Math.min(f, 1.5) * 100) / 100,
  };
}

/** Werkzeugliste im Format von Kiri:Moto (metrisch) */
export function kiriWerkzeuge() {
  return WERKZEUGE.map((w, i) => ({
    id: w.id,
    number: w.id,
    type: w.typ,
    name: w.name,
    metric: true,
    shaft_diam: w.d,
    shaft_len: 15,
    flute_diam: w.d,
    flute_len: w.schneide,
    taper_tip: 0,
    order: i,
  }));
}
