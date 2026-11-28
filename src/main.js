import { Ansicht } from './ansicht.js';
import { ladeDatei, bereite } from './modell.js';
import { MASCHINEN } from './maschinen.js';
import { MATERIALIEN, QUALITAET, WERKZEUGE, schnittwerte, werkzeug } from './werkzeuge.js';
import { berechne } from './cam.js';
import { lies as liesGcode, dauerText, uhr } from './gcode.js';
import { pruefe as pruefeHinterschnitt, LAGEN } from './hinterschnitt.js';
import { neuesFeld, profil, fahre, ladeStand, KOLLISIONS_TEXT } from './abtrag.js';
import { inApp, kannSteuern, kannUsb, modus, speicherDialog, steuerung } from './steuerung.js';

const $ = (id) => document.getElementById(id);
const alle = (sel) => [...document.querySelectorAll(sel)];

const zustand = {
  schritt: 1,
  maschine: localStorage.getItem('maschine') || 'carvera',
  rohEcken: null,
  dateiname: '',
  drehung: { x: 0, y: 0, z: 0 },
  skalierung: 1,
  modell: null,
  rohteil: null,
  rohteilVonHand: false,
  gcode: '',
  bahn: null,
  verbunden: false,
  maschinenzustand: '',
  verbindungsart: 'wlan',
  gewaehlteIp: localStorage.getItem('ip') || '',
};

const ansicht = new Ansicht($('leinwand'));

// ---------- kleine Helfer ----------
let meldeZeit;
function melde(text, fehler = false) {
  const m = $('meldung');
  m.textContent = text;
  m.classList.toggle('fehler', fehler);
  m.classList.remove('versteckt');
  clearTimeout(meldeZeit);
  meldeZeit = setTimeout(() => m.classList.add('versteckt'), fehler ? 7000 : 3500);
}
const zahl = (v, s = 1) => Number(v).toLocaleString('de-DE', { maximumFractionDigits: s });
function protokoll(text) {
  const p = $('protokoll');
  p.classList.remove('versteckt');
  const z = document.createElement('div');
  z.textContent = text;
  p.appendChild(z);
  while (p.children.length > 200) p.firstChild.remove();
  p.scrollTop = p.scrollHeight;
}

// ---------- Schritte ----------
function zeigeSchritt(n) {
  if (n === 2 && !zustand.modell) return;
  if (n === 3 && !zustand.gcode) return;
  zustand.schritt = n;
  alle('[data-tafel]').forEach((t) => t.classList.toggle('versteckt', Number(t.dataset.tafel) !== n));
  alle('#schritte button').forEach((b) => {
    const s = Number(b.dataset.schritt);
    b.classList.toggle('aktiv', s === n);
    b.classList.toggle('erledigt', s < n);
  });
  $('protokoll').classList.toggle('versteckt', n !== 3 || !$('protokoll').children.length);
}
alle('#schritte button').forEach((b) => b.addEventListener('click', () => zeigeSchritt(Number(b.dataset.schritt))));

// ---------- Schritt 1: Modell ----------
function maschinenwahl() {
  const box = $('maschinenwahl');
  box.innerHTML = '';
  for (const [k, m] of Object.entries(MASCHINEN)) {
    const b = document.createElement('button');
    b.innerHTML = `<span>${m.name}</span><small>${m.x} × ${m.y} × ${m.z} mm</small>`;
    b.classList.toggle('aktiv', k === zustand.maschine);
    b.addEventListener('click', () => {
      zustand.maschine = k;
      localStorage.setItem('maschine', k);
      maschinenwahl();
      aktualisiereSzene();
      verwirfBahnen();
    });
    box.appendChild(b);
  }
}

async function oeffne(datei) {
  try {
    zustand.rohEcken = await ladeDatei(datei);
    zustand.dateiname = datei.name.replace(/\.[^.]+$/, '');
    zustand.drehung = { x: 0, y: 0, z: 0 };
    zustand.skalierung = 1;
    $('skalierung').value = 100;
    zustand.rohteilVonHand = false;
    $('auftragsname').value = zustand.dateiname;
    neuBerechneModell();
    ansicht.blick('schraeg', zustand.rohteil);
  } catch (e) {
    melde(e.message, true);
  }
}

function neuBerechneModell() {
  if (!zustand.rohEcken) return;
  zustand.modell = bereite(zustand.rohEcken, zustand.drehung, zustand.skalierung);
  const g = zustand.modell.groesse;
  if (!zustand.rohteilVonHand) {
    zustand.rohteil = { x: aufrunden(g.x + 6), y: aufrunden(g.y + 6), z: aufrunden(g.z + 1) };
    $('rohX').value = zustand.rohteil.x;
    $('rohY').value = zustand.rohteil.y;
    $('rohZ').value = zustand.rohteil.z;
  }
  $('modellinfo').classList.remove('versteckt');
  $('modellinfo').innerHTML = `<b>${zustand.dateiname}</b><br>${zahl(g.x)} × ${zahl(g.y)} × ${zahl(g.z)} mm · ${zahl(zustand.modell.dreiecke, 0)} Dreiecke`;
  $('modellwerkzeuge').classList.remove('versteckt');
  $('leerhinweis').classList.add('versteckt');
  $('weiter1').disabled = false;
  aktualisiereSzene();
  verwirfBahnen();
  zeigeHinterschnitt();
}

// Prüfen, ob Bereiche von oben unerreichbar sind, und die beste Lage suchen
let hinterschnittZeit;
function zeigeHinterschnitt() {
  const box = $('hinterschnitt');
  zustand.hinterschnitt = null;
  ansicht.zeigeHinterschnitt(null);
  clearTimeout(hinterschnittZeit);
  box.className = 'info';
  box.textContent = 'Prüfe, ob alles von oben erreichbar ist …';
  hinterschnittZeit = setTimeout(() => {
    const jetzt = pruefeHinterschnitt(zustand.modell.ecken, 0.5);
    zustand.hinterschnitt = jetzt;
    const grenze = 50; // ab 0,05 cm³
    if (jetzt.volumen < grenze) {
      box.className = 'info gut';
      box.innerHTML = '<span class="titel">Von oben vollständig erreichbar</span>Keine Hinterschnitte in dieser Lage.';
      return;
    }
    ansicht.zeigeHinterschnitt(jetzt, zustand.modell.groesse, zustand.rohteil);
    const lagen = LAGEN.map((l) => ({ l, v: pruefeHinterschnitt(bereite(zustand.rohEcken, l.drehung, zustand.skalierung).ecken, 0.5).volumen }));
    const beste = lagen.reduce((a, b) => (b.v < a.v ? b : a));
    const cm3 = (v) => zahl(v / 1000, v < 1000 ? 2 : 1);
    box.className = 'info warn';
    let html = `<span class="titel">Hinterschnitt: ${cm3(jetzt.volumen)} cm³ von oben nicht erreichbar</span>` +
      'Rot markiert. Eine 3-Achs-Fräse kommt dort nicht hin, diese Bereiche bleiben stehen.';
    const schonBeste = beste.v >= jetzt.volumen * 0.95;
    if (schonBeste && jetzt.anteil < 0.05) {
      box.className = 'info';
      html = `<span class="titel">Beste Lage – ${cm3(jetzt.volumen)} cm³ bleiben stehen</span>` +
        'Kleine Bereiche (rot) sind auch so von oben nicht erreichbar und werden nicht gefräst.';
    } else if (beste.v < jetzt.volumen * 0.5) {
      html += `<br>Besser: <b>${beste.l.name}</b> – dann nur noch ${cm3(beste.v)} cm³.` +
        `<br><button class="uebernehmen" id="lageUebernehmen">Diese Lage übernehmen</button>`;
    } else {
      html += '<br>Keine Lage löst das. Das Teil müsste gewendet oder geteilt werden.';
    }
    box.innerHTML = html;
    $('lageUebernehmen')?.addEventListener('click', () => {
      zustand.drehung = { ...beste.l.drehung };
      zustand.rohteilVonHand = false;
      neuBerechneModell();
      ansicht.blick('schraeg', zustand.rohteil);
    });
  }, 30);
}
const aufrunden = (v) => Math.ceil(v * 2) / 2;

function pruefeRohteil() {
  const m = MASCHINEN[zustand.maschine];
  const r = zustand.rohteil, g = zustand.modell?.groesse;
  const h = $('rohteilHinweis');
  const warnungen = [];
  if (r && (r.x > m.x || r.y > m.y || r.z > m.z)) warnungen.push(`Das Rohteil ist größer als der Arbeitsbereich der ${m.name}.`);
  if (r && g && (g.x > r.x || g.y > r.y || g.z > r.z + 0.01)) warnungen.push('Das Modell passt nicht in das Rohteil.');
  h.textContent = warnungen.join(' ') || 'Das Modell liegt mittig im Rohteil, die Oberseite bündig mit der Oberkante.';
  h.classList.toggle('warn', warnungen.length > 0);
}

function aktualisiereSzene() {
  const m = MASCHINEN[zustand.maschine];
  const r = zustand.rohteil ?? { x: 100, y: 80, z: 20 };
  ansicht.zeigeBett(m, r);
  if (zustand.modell) {
    ansicht.zeigeRohteil(r);
    ansicht.zeigeModell(zustand.modell.ecken, zustand.modell.groesse, r);
  }
  pruefeRohteil();
}

const ablage = $('ablage');
$('datei').addEventListener('change', (e) => e.target.files[0] && oeffne(e.target.files[0]));
for (const ziel of [ablage, $('leinwand')]) {
  ziel.addEventListener('dragover', (e) => { e.preventDefault(); ablage.classList.add('ueber'); });
  ziel.addEventListener('dragleave', () => ablage.classList.remove('ueber'));
  ziel.addEventListener('drop', (e) => {
    e.preventDefault();
    ablage.classList.remove('ueber');
    const d = e.dataTransfer.files[0];
    if (d) oeffne(d);
  });
}
alle('[data-drehen]').forEach((b) => b.addEventListener('click', () => {
  zustand.drehung[b.dataset.drehen] += Math.PI / 2;
  zustand.rohteilVonHand = false;
  neuBerechneModell();
}));
$('skalierung').addEventListener('change', (e) => {
  const v = Math.max(1, Number(e.target.value) || 100);
  zustand.skalierung = v / 100;
  zustand.rohteilVonHand = false;
  neuBerechneModell();
});
for (const id of ['rohX', 'rohY', 'rohZ']) {
  $(id).addEventListener('change', () => {
    zustand.rohteil = { x: Number($('rohX').value), y: Number($('rohY').value), z: Number($('rohZ').value) };
    zustand.rohteilVonHand = true;
    aktualisiereSzene();
    if (zustand.hinterschnitt?.zellen.length) ansicht.zeigeHinterschnitt(zustand.hinterschnitt, zustand.modell.groesse, zustand.rohteil);
    verwirfBahnen();
  });
}
$('rohteilPassend').addEventListener('click', () => { zustand.rohteilVonHand = false; neuBerechneModell(); });
$('weiter1').addEventListener('click', () => zeigeSchritt(2));

// ---------- Schritt 2: Einrichten ----------
function fuelleAuswahl() {
  const mat = $('material');
  for (const [k, m] of Object.entries(MATERIALIEN)) mat.add(new Option(m.name, k));
  mat.value = localStorage.getItem('material') || 'hartholz';
  for (const sel of [$('werkzeugGrob'), $('werkzeugFein')]) {
    for (const w of WERKZEUGE) sel.add(new Option(`T${w.id} · ${w.name}`, w.id));
  }
  $('werkzeugGrob').value = localStorage.getItem('werkzeugGrob') || 1;
  $('werkzeugFein').value = localStorage.getItem('werkzeugFein') || 2;
}

// Maße der Fräser für die Kollisionsprüfung (je Werkzeug gespeichert)
function fraeserMasse(id) {
  const w = werkzeug(id);
  const alle = JSON.parse(localStorage.getItem('fraesermasse') || '{}');
  return { schneide: w.schneide, ausspannung: Math.max(w.schneide + 8, 20), halter: 20, ...(alle[id] || {}) };
}
function zeigeMasse() {
  const box = $('masseFelder');
  const ids = [...new Set([Number($('werkzeugGrob').value), Number($('werkzeugFein').value)])];
  box.innerHTML = '<div class="zeile"><span></span><span>Schneide</span><span>Ausspann.</span><span>Zange Ø</span></div>';
  for (const id of ids) {
    const m = fraeserMasse(id);
    const z = document.createElement('div');
    z.className = 'zeile';
    z.innerHTML = `<span>T${id} · ${werkzeug(id).name}</span>` +
      ['schneide', 'ausspannung', 'halter'].map((k) => `<input type="number" min="1" step="0.5" data-id="${id}" data-mass="${k}" value="${m[k]}" />`).join('');
    box.appendChild(z);
  }
  box.querySelectorAll('input').forEach((i) => i.addEventListener('change', () => {
    const alle = JSON.parse(localStorage.getItem('fraesermasse') || '{}');
    const id = i.dataset.id;
    alle[id] = { ...fraeserMasse(Number(id)), [i.dataset.mass]: Math.max(1, Number(i.value) || 1) };
    localStorage.setItem('fraesermasse', JSON.stringify(alle));
    if (zustand.bahn) starteKollisionspruefung();
  }));
}

function einstellungen() {
  return {
    maschine: zustand.maschine,
    material: $('material').value,
    werkzeugGrob: Number($('werkzeugGrob').value),
    werkzeugFein: Number($('werkzeugFein').value),
    qualitaet: Number($('qualitaet').value),
    bearbeitungen: alle('#bearbeitungen input:checked').map((i) => i.value),
  };
}

function zeigeSchnittwerte() {
  const e = einstellungen();
  const m = MASCHINEN[e.maschine];
  const g = schnittwerte(e.material, werkzeug(e.werkzeugGrob), m.drehzahl);
  $('schnittwerte').textContent =
    `${QUALITAET[e.qualitaet].name}: ${zahl(g.drehzahl, 0)} U/min, Vorschub ${zahl(g.vorschub, 0)} mm/min, ` +
    `Zustellung ${zahl(g.zustellung, 2)} mm.` + (m.wechsler ? ' T-Nummer = Platz im Werkzeugwechsler.' : ' Beim Werkzeugwechsel hält die Maschine an.');
  for (const k of ['material', 'werkzeugGrob', 'werkzeugFein']) localStorage.setItem(k, $(k).value);
}

for (const el of ['material', 'werkzeugGrob', 'werkzeugFein', 'qualitaet']) {
  $(el).addEventListener('change', () => { zeigeSchnittwerte(); zeigeMasse(); verwirfBahnen(); });
}
alle('#bearbeitungen input').forEach((i) => i.addEventListener('change', verwirfBahnen));

function verwirfBahnen() {
  stoppeSim();
  sim.ergebnis = null;
  sim.feld = null;
  $('kollisionen').classList.add('versteckt');
  $('arbeitsschritte').classList.add('versteckt');
  ansicht.zeigeMaterial(null);
  ansicht.markiere();
  zeigeEbenen(false);
  if (!zustand.gcode) return;
  zustand.gcode = '';
  zustand.bahn = null;
  ansicht.zeigeBahnen(null);
  ansicht.versteckeFraeser();
  $('ergebnis').classList.add('versteckt');
  $('simleiste').classList.add('versteckt');
  for (const id of ['simulieren', 'speichern', 'weiter2']) $(id).disabled = true;
  pruefeStartknopf();
}

$('berechnen').addEventListener('click', async () => {
  const knopf = $('berechnen');
  const balken = $('rechenbalken');
  verwirfBahnen();
  knopf.disabled = true;
  balken.classList.remove('versteckt');
  $('ergebnis').classList.add('versteckt');
  const zeige = (a, t) => {
    balken.querySelector('i').style.width = `${Math.round(a * 100)}%`;
    balken.querySelector('span').textContent = `${t} … ${Math.round(a * 100)} %`;
  };
  try {
    const gcode = await berechne(zustand.modell.ecken, zustand.rohteil, einstellungen(), zeige);
    zustand.gcode = gcode;
    zustand.bahn = liesGcode(gcode);
    if (!zustand.bahn.schnitte) throw new Error('Es wurden keine Fräsbahnen erzeugt. Passt der Fräser in die Formen des Modells?');
    ansicht.zeigeBahnen(zustand.bahn);
    const g = zustand.bahn.grenzen;
    const tiefe = -g.min[2];
    const e = $('ergebnis');
    e.className = 'info gut';
    e.innerHTML = `<b>Fertig berechnet</b><br>Geschätzte Fräszeit: <b>${dauerText(zustand.bahn.dauer)}</b><br>` +
      `Tiefste Stelle: ${zahl(tiefe, 2)} mm · ${zahl(gcode.split('\n').length, 0)} Zeilen`;
    if (tiefe > zustand.rohteil.z + 0.05) {
      e.className = 'info warn';
      e.innerHTML += '<br>Achtung: Die Bahnen gehen tiefer als das Rohteil. Opferplatte unterlegen!';
    }
    if (zustand.hinterschnitt?.volumen >= 50) {
      e.className = 'info warn';
      e.innerHTML += `<br>Hinterschnitt: ${zahl(zustand.hinterschnitt.volumen / 1000, 2)} cm³ werden nicht gefräst (siehe Schritt 1).`;
    }
    zeigeArbeitsschritte();
    for (const id of ['simulieren', 'speichern', 'weiter2']) $(id).disabled = false;
    sim.von = 0;
    sim.bis = zustand.bahn.eilgang.length;
    sim.pos = 0;
    starteKollisionspruefung();
    pruefeStartknopf();
  } catch (err) {
    const e = $('ergebnis');
    e.className = 'info fehler';
    e.textContent = err.message || String(err);
    console.error(err);
  } finally {
    knopf.disabled = false;
    balken.classList.add('versteckt');
  }
});

// ---------- Arbeitsschritte ----------
function sichtbareAbschnitte() {
  return zustand.bahn?.abschnitte.filter((a) => a.sichtbar) ?? [];
}

function zeigeArbeitsschritte() {
  const box = $('arbeitsschritte');
  box.classList.remove('versteckt');
  box.innerHTML = '<h3>Arbeitsschritte</h3><div class="schrittliste"></div>';
  const liste = box.querySelector('.schrittliste');
  const eintraege = [{ alle: true }, ...sichtbareAbschnitte()];
  for (const ab of eintraege) {
    const d = document.createElement('div');
    d.className = 'eintrag';
    if (ab.alle) {
      d.innerHTML = `<b>Alle Schritte</b><span></span><button title="Alle simulieren">▶</button><small>${dauerText(zustand.bahn.dauer)}</small>`;
      d.classList.toggle('aktiv', sim.abschnitt === null);
    } else {
      const w = werkzeug(ab.werkzeug);
      const hoehen = new Set(ab.ebenen.map((e) => e.z.toFixed(2))).size;
      const ebenen = hoehen > 1 ? ` · ${hoehen} Höhen` : '';
      d.innerHTML = `<b>${ab.name}</b><button class="auge" title="Bahnen ein-/ausblenden">👁</button><button title="Nur diesen Schritt simulieren">▶</button>` +
        `<small>T${ab.werkzeug} ${w.name} · ${dauerText(ab.dauer)}${ebenen}</small>`;
      d.classList.toggle('aktiv', sim.abschnitt === ab.index);
      const auge = d.querySelector('.auge');
      auge.addEventListener('click', (e) => {
        e.stopPropagation();
        ab.ausgeblendet = !ab.ausgeblendet;
        auge.classList.toggle('aus', ab.ausgeblendet);
        ansicht.zeigeAbschnitt(ab.index, !ab.ausgeblendet);
      });
      auge.classList.toggle('aus', !!ab.ausgeblendet);
    }
    const waehle = (abspielen) => {
      sim.abschnitt = ab.alle ? null : ab.index;
      sim.von = ab.alle ? 0 : ab.von;
      sim.bis = ab.alle ? zustand.bahn.eilgang.length : ab.bis;
      zeigeArbeitsschritte();
      oeffneSim();
      setzePos(sim.von);
      if (abspielen) starteSim();
    };
    d.addEventListener('click', () => waehle(false));
    d.querySelectorAll('button')[ab.alle ? 0 : 1].addEventListener('click', (e) => { e.stopPropagation(); waehle(true); });
    liste.appendChild(d);
  }
}

// ---------- Kollisionsprüfung (im Hintergrund) ----------
let pruefWorker = null;
function werkzeugeJeAbschnitt() {
  const aus = {};
  for (const ab of zustand.bahn.abschnitte) {
    if (!ab.werkzeug) continue;
    const w = werkzeug(ab.werkzeug);
    aus[ab.index] = { d: w.d, typ: w.typ, name: w.name, ...fraeserMasse(w.id) };
  }
  return aus;
}

function starteKollisionspruefung() {
  if (!zustand.bahn) return;
  pruefWorker?.terminate();
  const box = $('kollisionen');
  box.className = 'info';
  box.textContent = 'Kollisionsprüfung läuft …';
  const bahn = zustand.bahn;
  const werkzeuge = werkzeugeJeAbschnitt();
  pruefWorker = new Worker(new URL('./sim-worker.js', import.meta.url), { type: 'module' });
  pruefWorker.onmessage = (e) => {
    pruefWorker.terminate();
    pruefWorker = null;
    if (bahn !== zustand.bahn) return;
    if (!e.data.ok) {
      box.className = 'info fehler';
      box.textContent = 'Kollisionsprüfung fehlgeschlagen: ' + e.data.fehler;
      return;
    }
    const r = e.data.ergebnis;
    sim.ergebnis = r;
    sim.feld = neuesFeld(zustand.rohteil);
    sim.feldPos = 0;
    sim.profile = {};
    for (const [ab, w] of Object.entries(werkzeuge)) sim.profile[ab] = profil(w, sim.feld.zelle);
    ansicht.zeigeMaterial(sim.feld);
    zeigeKollisionen(r);
    if (!$('simleiste').classList.contains('versteckt')) setzePos(sim.pos);
    pruefeStartknopf();
  };
  pruefWorker.postMessage({
    bahn: { punkte: bahn.punkte, eilgang: bahn.eilgang, abschnittVon: bahn.abschnittVon },
    rohteil: zustand.rohteil,
    werkzeuge,
  });
}

function zeigeKollisionen(r) {
  const box = $('kollisionen');
  const k = r.kollisionen;
  if (!k.length) {
    box.className = 'info gut';
    box.innerHTML = '<span class="titel">Keine Kollisionen gefunden</span>Spannzange, Schneidenlänge und Eilgänge sind in Ordnung.';
    return;
  }
  box.className = 'info fehler';
  // je Art und Arbeitsschritt zusammenfassen: erste Stelle, Anzahl, größte Überschneidung
  const gruppen = {};
  for (const x of k) {
    const g = (gruppen[`${x.art}|${x.abschnitt}`] ??= { art: x.art, abschnitt: x.abschnitt, erste: x, anzahl: 0, tiefe: 0, zMin: Infinity, zMax: -Infinity });
    g.anzahl++;
    g.tiefe = Math.max(g.tiefe, x.tiefe);
    g.zMin = Math.min(g.zMin, x.z);
    g.zMax = Math.max(g.zMax, x.z);
  }
  const liste = Object.values(gruppen);
  let html = `<span class="titel">Kollisionen gefunden</span>`;
  for (const g of liste) {
    const ab = zustand.bahn.abschnitte[g.abschnitt];
    const bereich = g.anzahl >= 400 ? `ab Z ${zahl(g.zMax, 1)} mm` : g.zMax - g.zMin > 0.5 ? `Z ${zahl(g.zMax, 1)} bis ${zahl(g.zMin, 1)} mm` : `Z ${zahl(g.zMin, 1)} mm`;
    html += `<div style="margin-top:8px"><b>${KOLLISIONS_TEXT[g.art]}</b></div>` +
      `<div>${ab?.name ?? ''}: ${g.anzahl >= 400 ? 'mindestens ' : ''}${g.anzahl}× · ${bereich} · bis ${zahl(g.tiefe, 1)} mm</div>` +
      `<button class="kollision" data-seg="${g.erste.segment}" data-x="${g.erste.x}" data-y="${g.erste.y}" data-z="${g.erste.z}">Erste Stelle ansehen</button>`;
  }
  const gruppen_ = Object.fromEntries(liste.map((g) => [g.art, true]));
  if (gruppen_.spannzange || gruppen_.schneide) html += '<p class="hinweis">Abhilfe: längeren Fräser nehmen, weiter ausspannen oder das Teil anders legen.</p>';
  if (gruppen_.eilgang) html += '<p class="hinweis">Eilgänge durch Material entstehen oft, wenn vom Schruppen noch Rest stehen bleibt. Langsam fahren lassen oder Restmaterial verringern.</p>';
  box.innerHTML = html;
  box.querySelectorAll('.kollision').forEach((b) => b.addEventListener('click', () => {
    oeffneSim();
    sim.abschnitt = null; sim.von = 0; sim.bis = zustand.bahn.eilgang.length;
    setzePos(Number(b.dataset.seg) + 0.99);
    ansicht.markiere(Number(b.dataset.x), Number(b.dataset.y), Number(b.dataset.z));
  }));
}

// ---------- Simulation ----------
const sim = { pos: 0, von: 0, bis: 0, abschnitt: null, laeuft: false, ergebnis: null, feld: null, feldPos: 0, profile: null, letzte: 0 };

function oeffneSim() {
  $('simleiste').classList.remove('versteckt');
  zeigeEbenen(true);
}

function zeigeEbenen(an) {
  $('ebenenknoepfe').classList.toggle('versteckt', !an);
  const aktiv = (n) => document.querySelector(`[data-ebene="${n}"]`).classList.contains('aktiv');
  const sim_ = an && !!zustand.bahn;
  ansicht.zeige('material', sim_ && aktiv('material'));
  ansicht.zeige('modell', !sim_ || aktiv('modell'));
  ansicht.zeige('rohteil', !sim_ || !aktiv('material'));
  ansicht.zeige('bahnen', !sim_ || aktiv('bahnen'));
  ansicht.zeige('hinterschnitt', !sim_ || aktiv('modell'));
  ansicht.setzeSchnitt(sim_ && aktiv('schnitt'), zustand.rohteil);
  if (!an) ansicht.zeige('bahnen', true);
}
alle('[data-ebene]').forEach((b) => b.addEventListener('click', () => {
  b.classList.toggle('aktiv');
  zeigeEbenen(true);
}));

/** Position in Segmenten (mit Bruchteil) setzen und alles nachziehen */
function setzePos(p) {
  const bahn = zustand.bahn;
  if (!bahn) return;
  p = Math.max(sim.von, Math.min(sim.bis - 1e-6, p));
  sim.pos = p;
  const s = Math.floor(p), t = p - s;
  const q = bahn.punkte, o = s * 3;
  const x = q[o] + (q[o + 3] - q[o]) * t, y = q[o + 1] + (q[o + 4] - q[o + 1]) * t, z = q[o + 2] + (q[o + 5] - q[o + 2]) * t;
  // Fräser passend zum Arbeitsschritt
  const ab = bahn.abschnitte[bahn.abschnittVon[s]];
  if (ab?.werkzeug && sim.fraeser !== ab.werkzeug) {
    sim.fraeser = ab.werkzeug;
    const w = werkzeug(ab.werkzeug);
    ansicht.baueFraeser({ d: w.d, ...fraeserMasse(w.id) });
  }
  ansicht.setzeFraeser(x, y, z);
  ansicht.setzeFortschritt(p);
  // Material bis hierher abtragen (ab dem nächsten Zwischenstand)
  if (sim.ergebnis && sim.feld) {
    if (s < sim.feldPos) {
      const stand = sim.ergebnis.stand.filter((st) => st.segment <= s).pop();
      ladeStand(sim.feld, stand);
      sim.feldPos = stand.segment;
    }
    if (s > sim.feldPos) {
      const naechster = sim.ergebnis.stand.filter((st) => st.segment <= s).pop();
      if (naechster && naechster.segment > sim.feldPos) { ladeStand(sim.feld, naechster); sim.feldPos = naechster.segment; }
      fahre(sim.feld, bahn, sim.profile, sim.feldPos, s);
      sim.feldPos = s;
    }
    ansicht.setzeMaterial(sim.feld.h);
  }
  // Anzeige
  const zeit = bahn.zeiten[s] + (bahn.zeiten[s + 1] - bahn.zeiten[s]) * t;
  const von = bahn.zeiten[sim.von], bis = bahn.zeiten[sim.bis];
  $('simPos').value = Math.round(((zeit - von) / Math.max(bis - von, 1e-9)) * 10000);
  $('simZeit').textContent = `${uhr(zeit - von)} / ${uhr(bis - von)}`;
  let text = ab ? ab.name : '';
  if (ab?.ebenen.length > 1) {
    let n = 0;
    while (n + 1 < ab.ebenen.length && ab.ebenen[n + 1].segment <= s) n++;
    text += ` · Ebene ${n + 1} von ${ab.ebenen.length}`;
  }
  text += ` · Z ${zahl(z, 2)} mm` + (bahn.eilgang[s] ? ' · Eilgang' : '');
  $('simText').textContent = text;
}

function segmentZuZeit(zeit) {
  const z = zustand.bahn.zeiten;
  let lo = sim.von, hi = sim.bis;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (z[m + 1] < zeit) lo = m + 1; else hi = m;
  }
  const s = Math.min(lo, sim.bis - 1);
  const t0 = z[s], t1 = z[s + 1];
  return s + (t1 > t0 ? Math.min(1, Math.max(0, (zeit - t0) / (t1 - t0))) : 1);
}

function starteSim() {
  oeffneSim();
  if (sim.pos >= sim.bis - 0.01) setzePos(sim.von);
  sim.laeuft = true;
  $('simStart').textContent = '❚❚';
  sim.letzte = performance.now();
  requestAnimationFrame(simSchritt);
}
function stoppeSim() {
  sim.laeuft = false;
  $('simStart').textContent = '▶';
}
function simSchritt(jetzt) {
  if (!sim.laeuft || !zustand.bahn) return;
  const bahn = zustand.bahn;
  const dauer = bahn.zeiten[sim.bis] - bahn.zeiten[sim.von];
  const tempo = Number($('simTempo').value);
  // "in 1 Minute": Faktor so wählen, dass der Abschnitt 60 s dauert
  const faktor = tempo === 60 ? Math.max(1, dauer / 60) : tempo;
  const s = Math.floor(sim.pos);
  const zeit = bahn.zeiten[s] + (bahn.zeiten[s + 1] - bahn.zeiten[s]) * (sim.pos - s);
  const neu = zeit + ((jetzt - sim.letzte) / 1000) * faktor;
  sim.letzte = jetzt;
  setzePos(segmentZuZeit(neu));
  if (sim.pos >= sim.bis - 0.001) { stoppeSim(); return; }
  requestAnimationFrame(simSchritt);
}

function ebeneSpringen(richtung) {
  const bahn = zustand.bahn;
  const s = Math.floor(sim.pos);
  const ab = bahn.abschnitte[bahn.abschnittVon[s]];
  const ebenen = (sim.abschnitt === null ? bahn.abschnitte.filter((a) => a.sichtbar).flatMap((a) => a.ebenen) : ab.ebenen).map((e) => e.segment);
  let ziel;
  if (ebenen.length > 1) {
    ziel = richtung > 0 ? ebenen.find((e) => e > s) : [...ebenen].reverse().find((e) => e < s - 1);
  }
  if (ziel === undefined) ziel = s + richtung * Math.max(1, Math.round((sim.bis - sim.von) / 100));
  setzePos(ziel);
}

$('simulieren').addEventListener('click', () => {
  if (!sim.bis) { sim.von = 0; sim.bis = zustand.bahn.eilgang.length; }
  starteSim();
});
$('simStart').addEventListener('click', () => (sim.laeuft ? stoppeSim() : starteSim()));
$('simAnfang').addEventListener('click', () => { stoppeSim(); setzePos(sim.von); });
$('simZurueck').addEventListener('click', () => { stoppeSim(); setzePos(Math.ceil(sim.pos) - 1); });
$('simVor').addEventListener('click', () => { stoppeSim(); setzePos(Math.floor(sim.pos) + 1); });
$('simEbeneZurueck').addEventListener('click', () => { stoppeSim(); ebeneSpringen(-1); });
$('simEbeneVor').addEventListener('click', () => { stoppeSim(); ebeneSpringen(1); });
$('simPos').addEventListener('input', (e) => {
  stoppeSim();
  const bahn = zustand.bahn;
  const von = bahn.zeiten[sim.von], bis = bahn.zeiten[sim.bis];
  setzePos(segmentZuZeit(von + (bis - von) * (e.target.value / 10000)));
});
document.addEventListener('keydown', (e) => {
  if ($('simleiste').classList.contains('versteckt') || ['INPUT', 'SELECT'].includes(e.target.tagName)) return;
  if (e.key === ' ') { e.preventDefault(); sim.laeuft ? stoppeSim() : starteSim(); }
  if (e.key === 'ArrowRight') { stoppeSim(); e.shiftKey ? ebeneSpringen(1) : setzePos(Math.floor(sim.pos) + 1); }
  if (e.key === 'ArrowLeft') { stoppeSim(); e.shiftKey ? ebeneSpringen(-1) : setzePos(Math.ceil(sim.pos) - 1); }
});

$('speichern').addEventListener('click', async () => {
  const name = `${zustand.dateiname || 'fraeswerk'}.nc`;
  if (inApp) {
    const pfad = await speicherDialog(name);
    if (!pfad) return;
    try { await steuerung.speichern(pfad, zustand.gcode); melde('G-Code gespeichert'); } catch (e) { melde(String(e), true); }
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([zustand.gcode], { type: 'text/plain' }));
    a.download = name;
    a.click();
  }
});
$('weiter2').addEventListener('click', () => zeigeSchritt(3));

// ---------- Schritt 3: Fräsen ----------
alle('#verbindungsart button').forEach((b) => b.addEventListener('click', async () => {
  zustand.verbindungsart = b.dataset.art;
  alle('#verbindungsart button').forEach((x) => x.classList.toggle('aktiv', x === b));
  $('wlanFelder').classList.toggle('versteckt', b.dataset.art !== 'wlan');
  $('usbFelder').classList.toggle('versteckt', b.dataset.art !== 'usb');
  if (b.dataset.art === 'usb') {
    if (!MASCHINEN[zustand.maschine].usb) melde('Die Z1 wird von Fräswerk nur über WLAN unterstützt.', true);
    await ladeUsb();
  }
}));

async function ladeUsb() {
  const sel = $('usbPort');
  sel.innerHTML = '';
  try {
    const liste = await steuerung.usbAnschluesse();
    if (!liste.length) sel.add(new Option('Kein USB-Gerät gefunden', ''));
    for (const p of liste) sel.add(new Option(p, p));
  } catch (e) { melde(e.message || String(e), true); }
}
$('usbNeu').addEventListener('click', ladeUsb);

$('ip').value = zustand.gewaehlteIp;
$('suchen').addEventListener('click', async () => {
  const knopf = $('suchen');
  knopf.disabled = true;
  knopf.textContent = 'Suche läuft …';
  const box = $('funde');
  box.innerHTML = '';
  try {
    const funde = await steuerung.suchen();
    if (!funde.length) box.innerHTML = '<p class="hinweis">Keine Maschine gefunden. Ist sie eingeschaltet und im selben WLAN?</p>';
    for (const f of funde) {
      const b = document.createElement('button');
      b.innerHTML = `<span>${f.name}</span><small>${f.ip}${f.belegt ? ' · belegt' : ''}</small>`;
      b.addEventListener('click', () => {
        $('ip').value = `${f.ip}${f.port !== 2222 ? ':' + f.port : ''}`;
        alle('#funde button').forEach((x) => x.classList.toggle('aktiv', x === b));
      });
      box.appendChild(b);
    }
    if (funde.length === 1) box.firstChild.click();
  } catch (e) {
    melde(e.message || String(e), true);
  } finally {
    knopf.disabled = false;
    knopf.textContent = 'Im WLAN suchen';
  }
});

$('verbinden').addEventListener('click', async () => {
  const knopf = $('verbinden');
  const adresse = zustand.verbindungsart === 'usb' ? $('usbPort').value : $('ip').value.trim();
  if (!adresse) return melde(zustand.verbindungsart === 'usb' ? 'Bitte einen USB-Anschluss wählen.' : 'Bitte eine Maschine suchen oder die IP-Adresse eingeben.', true);
  knopf.disabled = true;
  knopf.textContent = 'Verbinde …';
  try {
    await steuerung.verbinden(zustand.verbindungsart, adresse);
    if (zustand.verbindungsart === 'wlan') localStorage.setItem('ip', adresse);
  } catch (e) {
    melde(e.message || String(e), true);
  } finally {
    knopf.disabled = false;
    knopf.textContent = 'Verbinden';
  }
});
$('trennen').addEventListener('click', () => steuerung.trennen().catch(() => {}));

function setzeVerbunden(an) {
  zustand.verbunden = an;
  const anz = $('verbindungsanzeige');
  anz.classList.toggle('an', an);
  anz.querySelector('b').textContent = an ? 'Verbunden' : 'Nicht verbunden';
  $('verbinden').classList.toggle('versteckt', an);
  $('trennen').classList.toggle('versteckt', !an);
  if (!an) {
    $('zustand').textContent = '–';
    $('zustand').className = 'zustand';
  }
  pruefeStartknopf();
}

const ZUSTAENDE = { Idle: 'Bereit', Run: 'Fräst', Hold: 'Angehalten', Pause: 'Pausiert', Alarm: 'Alarm', Home: 'Referenzfahrt', Sleep: 'Ruhezustand', Tool: 'Werkzeugwechsel', Wait: 'Wartet' };

function pruefeStartknopf() {
  const laeuft = ['Run', 'Hold', 'Pause', 'Tool', 'Home'].includes(zustand.maschinenzustand);
  $('starten').disabled = !(zustand.verbunden && zustand.gcode && !laeuft && !zustand.laedtHoch);
  $('pause').disabled = !(zustand.verbunden && zustand.maschinenzustand === 'Run');
  $('fortsetzen').disabled = !(zustand.verbunden && ['Pause', 'Hold'].includes(zustand.maschinenzustand));
  $('abbrechen').disabled = !(zustand.verbunden && laeuft);
}

steuerung.beiEreignis?.((e) => {
  switch (e.art) {
    case 'verbunden':
      setzeVerbunden(true);
      melde(`Verbunden (${e.usb ? 'USB' : 'WLAN'}, ${e.protokoll === 'Rahmen' ? 'Makera-Protokoll' : 'Smoothie-Protokoll'})`);
      break;
    case 'getrennt':
      setzeVerbunden(false);
      if (e.grund !== 'Getrennt') melde(`Verbindung verloren: ${e.grund}`, true);
      break;
    case 'status': {
      zustand.maschinenzustand = e.zustand;
      const z = $('zustand');
      const basis = e.zustand.split(':')[0];
      z.textContent = ZUSTAENDE[basis] ?? e.zustand;
      z.className = `zustand ${basis}`;
      const p = e.werkstueck_pos?.length ? e.werkstueck_pos : e.maschinen_pos;
      if (p?.length >= 3) {
        $('posX').textContent = zahl(p[0], 2);
        $('posY').textContent = zahl(p[1], 2);
        $('posZ').textContent = zahl(p[2], 2);
      }
      if (e.fortschritt?.length >= 2 && !zustand.laedtHoch) {
        zeigeAuftrag(e.fortschritt[1] / 100, `Fräst … ${zahl(e.fortschritt[1], 0)} %` + (e.fortschritt[2] ? ` · ${uhr(e.fortschritt[2])}` : ''));
      } else if (!zustand.laedtHoch && basis === 'Idle') {
        $('auftragsbalken').classList.add('versteckt');
      }
      pruefeStartknopf();
      break;
    }
    case 'upload':
      zeigeAuftrag(e.fertig / Math.max(e.gesamt, 1), `Hochladen … ${Math.round((e.fertig / Math.max(e.gesamt, 1)) * 100)} %`);
      break;
    case 'upload-fertig':
      zustand.laedtHoch = false;
      melde(e.gestartet ? 'Hochgeladen – der Auftrag startet.' : 'Hochgeladen.');
      zeigeAuftrag(0, 'Startet …');
      pruefeStartknopf();
      break;
    case 'fehler':
      zustand.laedtHoch = false;
      melde(e.text, true);
      protokoll('Fehler: ' + e.text);
      pruefeStartknopf();
      break;
    case 'meldung':
      protokoll(e.text);
      if (/^(ALARM|error)/i.test(e.text)) melde(e.text, true);
      break;
  }
});

function zeigeAuftrag(anteil, text) {
  const b = $('auftragsbalken');
  b.classList.remove('versteckt');
  b.querySelector('i').style.width = `${Math.round(Math.min(1, anteil) * 100)}%`;
  b.querySelector('span').textContent = text;
}

async function sende(text) {
  try { await steuerung.befehl(text); } catch (e) { melde(e.message || String(e), true); }
}
alle('[data-cmd]').forEach((b) => b.addEventListener('click', () => sende(b.dataset.cmd)));

let schrittweite = 1;
alle('#schrittweite button').forEach((b) => b.addEventListener('click', () => {
  schrittweite = Number(b.dataset.weite);
  alle('#schrittweite button').forEach((x) => x.classList.toggle('aktiv', x === b));
}));
alle('[data-jog]').forEach((b) => b.addEventListener('click', () => {
  const achse = b.dataset.jog[0];
  const v = b.dataset.jog[1] === '-' ? -schrittweite : schrittweite;
  const f = achse === 'Z' ? 500 : 2000;
  sende(`$J ${achse}${v} F${f}`);
}));
$('nullXY').addEventListener('click', () => sende('G10L20P0X0Y0'));
$('nullZ').addEventListener('click', () => sende('G10L20P0Z0'));

$('starten').addEventListener('click', async () => {
  const k = sim.ergebnis?.kollisionen.length ?? 0;
  if (k && !confirm(`ACHTUNG: Die Kollisionsprüfung hat ${k} ${k === 1 ? 'Kollision' : 'Kollisionen'} gefunden. Dabei kann der Fräser brechen oder die Maschine Schaden nehmen.\n\nTrotzdem starten?`)) return;
  if (!confirm('Ist der Nullpunkt gesetzt, das Rohteil fest eingespannt und der richtige Fräser eingesetzt?\n\nDann jetzt hochladen und starten.')) return;
  zustand.laedtHoch = true;
  pruefeStartknopf();
  zeigeAuftrag(0, 'Hochladen …');
  try {
    const name = $('auftragsname').value.trim() || zustand.dateiname || 'fraeswerk';
    await steuerung.hochladen(name, zustand.gcode, true);
  } catch (e) {
    zustand.laedtHoch = false;
    melde(e.message || String(e), true);
    pruefeStartknopf();
  }
});
$('pause').addEventListener('click', () => sende('suspend'));
$('fortsetzen').addEventListener('click', () => {
  if (zustand.maschinenzustand === 'Hold') steuerung.echtzeit('weiter').catch((e) => melde(String(e), true));
  else sende('resume');
});
$('abbrechen').addEventListener('click', () => { if (confirm('Auftrag wirklich abbrechen?')) sende('abort'); });

// ---------- Ansicht ----------
alle('[data-blick]').forEach((b) => b.addEventListener('click', () => ansicht.blick(b.dataset.blick, zustand.rohteil)));

// ---------- Start ----------
// Zugang für den automatischen Test (tests/cam-test.mjs)
if (new URLSearchParams(location.search).has('test')) window.fraeswerkTest = { berechne, liesGcode, oeffne, zustand, sim };
maschinenwahl();
fuelleAuswahl();
zeigeSchnittwerte();
zeigeMasse();
aktualisiereSzene();
ansicht.blick('schraeg', { x: 120, y: 90, z: 20 });
if (!kannSteuern) protokoll('Hinweis: Ohne Fräswerk-Server gehen nur Schritt 1 und 2. Die Maschine steuert die Windows-App oder die Web-Version auf dem NUC.');
if (!kannUsb) $('verbindungsart').classList.add('versteckt');
if (modus === 'server') document.title = 'Fräswerk · Web';
