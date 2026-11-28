// Berechnet Fräsbahnen mit dem CAM-Kern von Kiri:Moto (MIT-Lizenz, grid.space).
// Der Kern liegt beim Bauen unter /lib (siehe scripts/kiri-holen.sh).
import { kiriGeraet, MASCHINEN } from './maschinen.js';
import { kiriWerkzeuge, QUALITAET, schnittwerte, werkzeug } from './werkzeuge.js';

let kiri = null;

// Ohne HTTPS (z. B. http://192.168.1.30:8071) ist die Seite nicht "cross-origin isolated".
// Dann gibt es keinen SharedArrayBuffer – der CAM-Kern rechnet dann mit nur einem Hilfs-Thread,
// der seine Ergebnisse als Nachricht zurückgibt (siehe scripts/kiri-holen.sh).
const isoliert = !!self.crossOriginIsolated && !!self.SharedArrayBuffer;
if (!self.SharedArrayBuffer) self.SharedArrayBuffer = ArrayBuffer;

async function ladeKern() {
  if (kiri) return kiri;
  // volle Adresse, damit Vite den Pfad nicht umschreibt
  const pfad = `${location.origin}/lib/kiri/run/engine.js`;
  try {
    kiri = await import(/* @vite-ignore */ pfad);
  } catch (e) {
    console.error(e);
    throw new Error(`Der CAM-Kern (Kiri:Moto) ließ sich nicht laden: ${e?.message ?? e}`);
  }
  return kiri;
}

/** Baut die Bearbeitungsschritte für Kiri:Moto aus den Einstellungen der Oberfläche. */
export function baueSchritte(e) {
  const m = MASCHINEN[e.maschine];
  const q = QUALITAET[e.qualitaet];
  const grob = werkzeug(e.werkzeugGrob);
  const fein = werkzeug(e.werkzeugFein);
  const wg = schnittwerte(e.material, grob, m.drehzahl);
  const wf = schnittwerte(e.material, fein, m.drehzahl);
  const ops = [];
  const mit = new Set(e.bearbeitungen);

  if (mit.has('planen')) {
    ops.push({
      type: 'level', tool: grob.id, spindle: wg.drehzahl, step: 0.5, stepz: 0,
      rate: wg.vorschub, down: 0, inset: 0, stock: true,
    });
  }
  if (mit.has('schruppen')) {
    ops.push({
      type: 'rough', tool: grob.id, spindle: wg.drehzahl, direction: 'climb',
      down: wg.zustellung, step: q.grob, rate: wg.vorschub, plunge: wg.eintauchen,
      leave: mit.has('schlichten') ? 0.3 : 0, leavez: mit.has('schlichten') ? 0.2 : 0,
      all: true, voids: false, flats: true, inside: false, omitthru: false,
      ov_topz: 0, ov_botz: 0, ov_conv: true,
    });
  }
  if (mit.has('schlichten')) {
    for (const achse of q.beideRichtungen ? ['X', 'Y'] : ['X']) {
      ops.push({
        type: 'contour', tool: fein.id, spindle: wf.drehzahl, step: q.fein,
        rate: wf.vorschub, angle: 85, leave: 0, tolerance: 0, flatness: 0.001,
        reduction: 2, bridging: 0, bottom: false, curves: true, inside: false,
        clipto: false, filter: [], axis: achse,
      });
    }
  }
  if (mit.has('ausschneiden')) {
    ops.push({
      type: 'outline', tool: grob.id, spindle: wg.drehzahl, direction: 'climb',
      step: 0.4, steps: 1, down: wg.zustellung, rate: wg.vorschub, plunge: wg.eintauchen,
      dogbones: false, revbones: false, omitvoid: false, omitthru: false,
      outside: true, inside: false, wide: false, top: false,
      ov_topz: 0, ov_botz: 0, ov_conv: true,
    });
  }
  return { ops, werte: { grob: wg, fein: wf } };
}

/**
 * @param {Float32Array} ecken  Modell, Mitte X/Y = 0, Unterseite Z = 0
 * @param {object} rohteil {x,y,z} in mm
 * @param {object} e Einstellungen aus der Oberfläche
 * @param {(anteil:number, text:string)=>void} fortschritt
 */
export async function berechne(ecken, rohteil, e, fortschritt = () => {}) {
  const { Engine } = await ladeKern();
  const { ops } = baueSchritte(e);
  if (!ops.length) throw new Error('Bitte mindestens eine Bearbeitung auswählen.');

  const melde = (nachricht) => {
    const s = nachricht.slice?.update ?? nachricht.slice?.progress;
    if (typeof s === 'number') fortschritt(0.05 + s * 0.6, 'Fräsbahnen berechnen');
    const p = nachricht.prepare?.update;
    if (typeof p === 'number') fortschritt(0.65 + p * 0.25, 'Reihenfolge planen');
    else if (Array.isArray(p) && typeof p[0] === 'number') fortschritt(0.65 + p[0] * 0.25, 'Reihenfolge planen');
    if (nachricht.export) fortschritt(0.95, 'G-Code schreiben');
  };

  const eng = new Engine().setListener(melde).setMode('CAM');
  eng.widget.loadVertices(ecken).center();
  eng.setTopOffset(0);
  eng.setDevice(kiriGeraet(e.maschine));
  eng.setTools(kiriWerkzeuge());
  eng.setProcess({
    ops,
    op2: [],
    camStockOffset: false,
    camStockX: rohteil.x,
    camStockY: rohteil.y,
    camStockZ: rohteil.z,
    camStockOn: true,
    camStockClipTo: false,
    camOriginTop: true,
    camOriginCenter: false,
    camZAnchor: 'top',
    camZOffset: 0,
    camZBottom: 0,
    camZThru: 0,
    camZClearance: 3,
    camFastFeed: 3000,
    camFastFeedZ: 600,
    camDepthFirst: true,
    camEaseDown: true,
    camEaseAngle: 10,
    camToolInit: true,
    camConventional: false,
    camArcEnabled: false,
    outputInvertX: false,
    outputInvertY: false,
  });
  // Rohteil mittig um das Modell, Nullpunkt vordere linke Ecke oben
  eng.settings.stock = { x: rohteil.x, y: rohteil.y, z: rohteil.z, center: { x: 0, y: 0, z: rohteil.z / 2 } };
  eng.setOrigin(-rohteil.x / 2, rohteil.y / 2, rohteil.z + 0.01);

  fortschritt(0.02, 'Modell vorbereiten');
  await eng.slice();
  await eng.prepare();
  const gcode = await eng.export();
  fortschritt(1, 'Fertig');
  return gcode;
}
