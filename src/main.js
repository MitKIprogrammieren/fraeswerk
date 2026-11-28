import { Ansicht } from './ansicht.js';
import { ladeDatei, bereite } from './modell.js';
import { MASCHINEN } from './maschinen.js';
import { MATERIALIEN, QUALITAET, WERKZEUGE, schnittwerte, werkzeug } from './werkzeuge.js';
import { berechne } from './cam.js';
import { lies as liesGcode, dauerText, uhr } from './gcode.js';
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
  $(el).addEventListener('change', () => { zeigeSchnittwerte(); verwirfBahnen(); });
}
alle('#bearbeitungen input').forEach((i) => i.addEventListener('change', verwirfBahnen));

function verwirfBahnen() {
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
    ansicht.baueFraeser(werkzeug(einstellungen().werkzeugFein).d);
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
    for (const id of ['simulieren', 'speichern', 'weiter2']) $(id).disabled = false;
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

// Simulation
let simLaeuft = false, simT = 0, simLetzte = 0;
$('simulieren').addEventListener('click', () => {
  $('simleiste').classList.remove('versteckt');
  simT = 0;
  starteSim();
});
function starteSim() {
  simLaeuft = true;
  $('simStart').textContent = '❚❚';
  simLetzte = performance.now();
  requestAnimationFrame(simSchritt);
}
function simSchritt(jetzt) {
  if (!simLaeuft || !zustand.bahn) return;
  // die ganze Bahn in etwa 40 Sekunden abspielen
  simT = Math.min(1, simT + (jetzt - simLetzte) / 40000);
  simLetzte = jetzt;
  zeigeSim();
  if (simT >= 1) { simLaeuft = false; $('simStart').textContent = '▶'; return; }
  requestAnimationFrame(simSchritt);
}
function zeigeSim() {
  const sek = ansicht.simuliere(simT);
  $('simPos').value = Math.round(simT * 1000);
  $('simZeit').textContent = `${uhr(sek)} / ${uhr(zustand.bahn.dauer)}`;
}
$('simStart').addEventListener('click', () => {
  if (simLaeuft) { simLaeuft = false; $('simStart').textContent = '▶'; return; }
  if (simT >= 1) simT = 0;
  starteSim();
});
$('simPos').addEventListener('input', (e) => { simLaeuft = false; $('simStart').textContent = '▶'; simT = e.target.value / 1000; zeigeSim(); });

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
if (new URLSearchParams(location.search).has('test')) window.fraeswerkTest = { berechne, liesGcode };
maschinenwahl();
fuelleAuswahl();
zeigeSchnittwerte();
aktualisiereSzene();
ansicht.blick('schraeg', { x: 120, y: 90, z: 20 });
if (!kannSteuern) protokoll('Hinweis: Ohne Fräswerk-Server gehen nur Schritt 1 und 2. Die Maschine steuert die Windows-App oder die Web-Version auf dem NUC.');
if (!kannUsb) $('verbindungsart').classList.add('versteckt');
if (modus === 'server') document.title = 'Fräswerk · Web';
