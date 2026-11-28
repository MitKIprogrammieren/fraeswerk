// Hintergrund-Thread: ganzer Ablauf mit Materialabtrag und Kollisionsprüfung
import { simuliere } from './abtrag.js';

self.onmessage = (e) => {
  const { bahn, rohteil, werkzeuge } = e.data;
  try {
    const t = performance.now();
    const ergebnis = simuliere(bahn, rohteil, werkzeuge);
    ergebnis.dauer = performance.now() - t;
    self.postMessage({ ok: true, ergebnis }, ergebnis.stand.map((s) => s.hoehen.buffer));
  } catch (fehler) {
    self.postMessage({ ok: false, fehler: String(fehler?.message ?? fehler) });
  }
};
