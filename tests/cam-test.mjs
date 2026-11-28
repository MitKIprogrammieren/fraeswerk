// Prüft im echten Browser, ob der CAM-Kern für alle drei Maschinen G-Code erzeugt.
// Aufruf (nach scripts/kiri-holen.sh): node tests/cam-test.mjs
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

// Testet die gebaute Seite (dist) mit dem echten Fräswerk-Server.
const PORT = process.env.OHNE_ISOLATION ? '1422' : '1421';
const server = spawn('target/debug/fraeswerk-server', [], {
  stdio: 'ignore',
  env: { ...process.env, PORT, FRAESWERK_SEITE: 'dist', ...(process.env.OHNE_ISOLATION ? { FRAESWERK_OHNE_ISOLATION: '1' } : {}) },
});
console.log(process.env.OHNE_ISOLATION ? 'Modus: ohne Isolation (wie http im Heimnetz)' : 'Modus: mit Isolation');
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
let fehler = 0;

try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch {}
    await warte(500);
  }
  const browser = await chromium.launch();
  const seite = await browser.newPage();
  seite.on('pageerror', (e) => console.log('Seitenfehler:', e.message));
  seite.on('console', (m) => !/GL Driver|Multiple instances/.test(m.text()) && console.log('Konsole[' + m.type() + ']:', m.text().slice(0, 300)));
  seite.on('requestfailed', (r) => console.log('Anfrage fehlgeschlagen:', r.url()));
  seite.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), r.url()));
  await seite.goto(`http://localhost:${PORT}/?test`);
  const iso = await seite.evaluate(() => self.crossOriginIsolated);
  console.log('crossOriginIsolated:', iso);
  if (iso === !!process.env.OHNE_ISOLATION) { console.log('FEHLER: falscher Testmodus'); fehler++; }

  for (const maschine of ['carvera', 'air', 'z1']) {
    const ergebnis = await Promise.race([new Promise((_, nein) => setTimeout(() => nein(new Error('Zeitüberschreitung nach 4 Minuten')), 240000)), seite.evaluate(async (maschine) => {
      for (let i = 0; i < 100 && !window.fraeswerkTest; i++) await new Promise((r) => setTimeout(r, 100));
      const { berechne, liesGcode: lies } = window.fraeswerkTest;
      // Halbkugel-artige Kuppel 40 x 40 x 10 mm als Testmodell
      const ecken = [];
      const n = 24, r = 20, h = 10;
      const p = (i, j) => {
        const x = -r + (2 * r * i) / n, y = -r + (2 * r * j) / n;
        const z = Math.max(0.5, h * (1 - (x * x + y * y) / (r * r)));
        return [x, y, z];
      };
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const a = p(i, j), b = p(i + 1, j), c = p(i + 1, j + 1), d = p(i, j + 1);
        ecken.push(...a, ...b, ...c, ...a, ...c, ...d);
        // Boden
        const u = [a[0], a[1], 0], v = [b[0], b[1], 0], w = [c[0], c[1], 0], q = [d[0], d[1], 0];
        ecken.push(...u, ...w, ...v, ...u, ...q, ...w);
      }
      // Seitenwände
      for (let k = 0; k < n; k++) {
        const ränder = [[p(k, 0), p(k + 1, 0)], [p(n, k), p(n, k + 1)], [p(k + 1, n), p(k, n)], [p(0, k + 1), p(0, k)]];
        for (const [o1, o2] of ränder) {
          const u1 = [o1[0], o1[1], 0], u2 = [o2[0], o2[1], 0];
          ecken.push(...o1, ...u1, ...u2, ...o1, ...u2, ...o2);
        }
      }
      let letzter = '';
      const gcode = await berechne(new Float32Array(ecken), { x: 46, y: 46, z: 11 }, {
        maschine, material: 'hartholz', werkzeugGrob: 1, werkzeugFein: 2, qualitaet: 0,
        bearbeitungen: ['schruppen', 'schlichten', 'ausschneiden'],
      }, (a, t) => { const z = `${t} ${Math.round(a * 100)}%`; if (z !== letzter) { letzter = z; console.log('Fortschritt ' + z); } });
      const b = lies(gcode);
      let hs = 2166136261; for (const z of gcode.split('\n')) { if (z.startsWith(';')) continue; for (let i = 0; i < z.length; i++) { hs ^= z.charCodeAt(i); hs = Math.imul(hs, 16777619) >>> 0; } }
      return { pruefsumme: hs.toString(16), zeilen: gcode.split('\n').length, schnitte: b.schnitte, min: b.grenzen.min, max: b.grenzen.max, kopf: gcode.split('\n').slice(0, 12).join('\n') };
    }, maschine)]);
    console.log(`\n${maschine}: ${ergebnis.zeilen} Zeilen, ${ergebnis.schnitte} Schnittbewegungen, Prüfsumme ${ergebnis.pruefsumme}`);
    console.log(`  Bereich X ${ergebnis.min[0].toFixed(2)}..${ergebnis.max[0].toFixed(2)}  Y ${ergebnis.min[1].toFixed(2)}..${ergebnis.max[1].toFixed(2)}  Z ${ergebnis.min[2].toFixed(2)}..${ergebnis.max[2].toFixed(2)}`);
    
    const [x0, y0, z0] = ergebnis.min, [x1, y1, z1] = ergebnis.max;
    const ok = ergebnis.schnitte > 100
      && x0 > -5 && y0 > -5 && x1 < 51 && y1 < 51   // im Rohteil (+ Fräserradius), Nullpunkt vorne links
      && z1 <= 0.5 && z0 >= -11.5;                  // Z0 = Oberkante
    if (!ok) { console.log('  -> FEHLER: unplausible Fräsbahnen'); fehler++; }
  }
  await browser.close();
} catch (e) {
  console.error(e);
  fehler++;
} finally {
  server.kill();
}
process.exit(fehler ? 1 : 0);
