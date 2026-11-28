// Prüft Materialabtrag und Kollisionserkennung an einer künstlichen Tasche.
// Aufruf: node tests/abtrag-test.mjs
import { simuliere, neuesFeld, fahre, profil, ladeStand } from '../src/abtrag.js';
import { pruefe, LAGEN } from '../src/hinterschnitt.js';

let fehler = 0;
const pruef = (ok, text) => { console.log((ok ? 'OK    ' : 'FEHLER') + ' ' + text); if (!ok) fehler++; };

// Bahn: Tasche 20x20 mm mittig in 60x60x40, Ebenen von -1 bis -30 mm, danach ein Eilgang durchs Material
const p = [30, 30, 5], e = [], ab = [];
const zu = (x, y, z, schnell = 0) => { p.push(x, y, z); e.push(schnell); ab.push(0); };
for (let z = -1; z >= -30; z--) {
  zu(30, 30, z);
  for (let r = 1; r <= 8.4; r += 1.2) { zu(30 - r, 30 - r, z); zu(30 + r, 30 - r, z); zu(30 + r, 30 + r, z); zu(30 - r, 30 + r, z); zu(30 - r, 30 - r, z); }
}
zu(30, 30, 5, 1);
zu(5, 5, -5, 1); // Eilgang hinein ins volle Material
const bahn = { punkte: new Float32Array(p), eilgang: Uint8Array.from(e), abschnittVon: Int16Array.from(ab) };
const wz = { 0: { d: 3.175, typ: 'endmill', schneide: 12, ausspannung: 20, halter: 20 } };
const r = simuliere(bahn, { x: 60, y: 60, z: 40 }, wz);
const arten = (a) => r.kollisionen.filter((k) => k.art === a);
pruef(arten('spannzange').length > 0, `Spannzange erkannt (erste bei Z ${arten('spannzange')[0]?.z.toFixed(1)})`);
pruef(arten('spannzange').every((k) => k.z < -19.9), 'Spannzange erst unterhalb Z −20');
pruef(arten('schneide').length === 0, 'keine falsche Schneiden-Warnung (Tasche ebenenweise)');
pruef(arten('eilgang').length === 1, 'Eilgang durchs Material erkannt');

// Abtrag: Tasche ist 30 mm tief, Rand unberührt
const f = neuesFeld({ x: 60, y: 60, z: 40 });
ladeStand(f, r.stand[r.stand.length - 1]);
const mitte = f.h[Math.round(30 / f.zelle) * f.nx + Math.round(30 / f.zelle)];
const rand = f.h[Math.round(5 / f.zelle) * f.nx + Math.round(50 / f.zelle)];
pruef(Math.abs(mitte + 30) < 0.01, `Taschenboden bei ${mitte.toFixed(2)} mm`);
pruef(Math.abs(rand) < 0.01, `Rand unberührt (${rand.toFixed(2)} mm)`);

// Spulen: Zwischenstand + Rest abfahren ergibt dasselbe wie die ganze Simulation
const g = neuesFeld({ x: 60, y: 60, z: 40 });
const z = r.stand[Math.floor(r.stand.length / 2)];
ladeStand(g, z);
fahre(g, bahn, { 0: profil(wz[0], g.zelle) }, z.segment, bahn.eilgang.length);
let abw = 0; for (let i = 0; i < g.h.length; i++) abw = Math.max(abw, Math.abs(g.h[i] - f.h[i]));
pruef(abw < 0.02, `Spulen ab Zwischenstand stimmt (Abweichung ${abw.toFixed(3)} mm)`);

// Hinterschnitt: geschlossener Kasten 40x30x20, Öffnung nach +Y
const kasten = [];
const quader = (x0, y0, z0, x1, y1, z1) => {
  const v = [[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]];
  for (const [a,b,c] of [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]]) kasten.push(...v[a], ...v[b], ...v[c]);
};
quader(0, 0, 0, 40, 30, 2); quader(0, 0, 18, 40, 30, 20); quader(0, 0, 2, 2, 30, 18); quader(38, 0, 2, 40, 30, 18); quader(2, 0, 2, 38, 2, 18);
const drehe = (ecken, d) => { // nur Drehungen um 90°-Vielfache
  const a = new Float32Array(ecken.length);
  for (let i = 0; i < ecken.length; i += 3) {
    let [x, y, zz] = [ecken[i], ecken[i + 1], ecken[i + 2]];
    if (d.x) { const c = Math.round(Math.cos(d.x)), s = Math.round(Math.sin(d.x)); [y, zz] = [c * y - s * zz, s * y + c * zz]; }
    if (d.y) { const c = Math.round(Math.cos(d.y)), s = Math.round(Math.sin(d.y)); [x, zz] = [c * x + s * zz, -s * x + c * zz]; }
    a[i] = x; a[i + 1] = y; a[i + 2] = zz;
  }
  return a;
};
const werte = LAGEN.map((l) => ({ l, v: pruefe(drehe(new Float32Array(kasten), l.drehung), 0.5).volumen }));
const beste = werte.reduce((a, b) => (b.v < a.v ? b : a));
for (const w of werte) console.log(`       ${w.l.name.padEnd(18)} ${w.l.oben}: ${(w.v / 1000).toFixed(2)} cm³ unerreichbar`);
pruef(werte[0].v > 10000, 'Kasten wie geladen: Innenraum als unerreichbar erkannt');
pruef(beste.l.oben === '+Y' && beste.v < 100, `beste Lage ist Öffnung oben (${beste.l.name})`);

process.exit(fehler ? 1 : 0);
