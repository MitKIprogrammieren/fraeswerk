// 3D-Ansicht: Maschinenbett, Rohteil, Modell, Fräsbahnen und Simulation.
// Weltkoordinaten = Werkstückkoordinaten: X0/Y0 vordere linke Rohteilecke,
// Z0 Oberkante Rohteil (das Rohteil liegt also zwischen -Höhe und 0).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export class Ansicht {
  constructor(behaelter) {
    this.behaelter = behaelter;
    this.szene = new THREE.Scene();
    this.szene.background = new THREE.Color(0xeef1f5);
    this.kamera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
    this.kamera.up.set(0, 0, 1);
    this.zeichner = new THREE.WebGLRenderer({ antialias: true });
    this.zeichner.setPixelRatio(window.devicePixelRatio);
    behaelter.appendChild(this.zeichner.domElement);
    this.steuerung = new OrbitControls(this.kamera, this.zeichner.domElement);
    this.steuerung.enableDamping = true;

    this.szene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const sonne = new THREE.DirectionalLight(0xffffff, 1.6);
    sonne.position.set(200, -300, 500);
    this.szene.add(sonne);

    this.gruppen = {};
    for (const n of ['bett', 'rohteil', 'modell', 'bahnen', 'fraeser']) {
      this.gruppen[n] = new THREE.Group();
      this.szene.add(this.gruppen[n]);
    }
    this.baueFraeser(3.175);
    this.gruppen.fraeser.visible = false;

    new ResizeObserver(() => this.groesse()).observe(behaelter);
    this.groesse();
    const schleife = () => {
      this.steuerung.update();
      this.zeichner.render(this.szene, this.kamera);
      requestAnimationFrame(schleife);
    };
    schleife();
  }

  groesse() {
    const { clientWidth: b, clientHeight: h } = this.behaelter;
    if (!b || !h) return;
    this.zeichner.setSize(b, h);
    this.kamera.aspect = b / h;
    this.kamera.updateProjectionMatrix();
  }

  leere(name) {
    const g = this.gruppen[name];
    for (const k of [...g.children]) {
      g.remove(k);
      k.traverse?.((t) => { t.geometry?.dispose(); t.material?.dispose?.(); });
    }
  }

  /** Bett der Maschine; das Rohteil liegt an der vorderen linken Ecke + Rand */
  zeigeBett(maschine, rohteil) {
    this.leere('bett');
    const rand = 20;
    const ox = -rand, oy = -rand, oz = -rohteil.z;
    const bett = new THREE.Mesh(
      new THREE.PlaneGeometry(maschine.x, maschine.y),
      new THREE.MeshStandardMaterial({ color: 0xd9dee5, roughness: 0.9 }),
    );
    bett.position.set(ox + maschine.x / 2, oy + maschine.y / 2, oz - 0.05);
    this.gruppen.bett.add(bett);
    const raster = new THREE.GridHelper(Math.max(maschine.x, maschine.y), Math.max(maschine.x, maschine.y) / 10, 0xc3cad3, 0xccd2da);
    raster.rotation.x = Math.PI / 2;
    raster.position.set(ox + Math.max(maschine.x, maschine.y) / 2, oy + Math.max(maschine.x, maschine.y) / 2, oz);
    raster.material.transparent = true;
    raster.material.opacity = 0.6;
    const maske = new THREE.Group();
    maske.add(raster);
    this.gruppen.bett.add(maske);
    // Umriss des Arbeitsbereichs
    const umriss = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(maschine.x, maschine.y, 0.01)),
      new THREE.LineBasicMaterial({ color: 0x8a95a3 }),
    );
    umriss.position.copy(bett.position);
    this.gruppen.bett.add(umriss);
    // Nullpunkt-Achsen
    const achsen = new THREE.AxesHelper(25);
    achsen.position.set(0, 0, 0.1);
    this.gruppen.bett.add(achsen);
    this.massstab = Math.max(maschine.x, maschine.y);
  }

  zeigeRohteil(r) {
    this.leere('rohteil');
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(r.x, r.y, r.z),
      new THREE.MeshStandardMaterial({ color: 0xc89c62, transparent: true, opacity: 0.25, depthWrite: false }),
    );
    box.position.set(r.x / 2, r.y / 2, -r.z / 2);
    this.gruppen.rohteil.add(box);
    const kanten = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), new THREE.LineBasicMaterial({ color: 0xa87a3e }));
    kanten.position.copy(box.position);
    this.gruppen.rohteil.add(kanten);
  }

  /** Modell mittig im Rohteil, Oberseite bündig mit der Rohteiloberkante */
  zeigeModell(ecken, groesse, rohteil) {
    this.leere('modell');
    if (!ecken) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(ecken, 3));
    g.computeVertexNormals();
    const netz = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x6f8fb5, roughness: 0.55, metalness: 0.05 }));
    netz.position.set(rohteil.x / 2, rohteil.y / 2, -groesse.z);
    this.gruppen.modell.add(netz);
  }

  zeigeBahnen(bahn) {
    this.leere('bahnen');
    this.bahn = bahn;
    if (!bahn) return;
    const { punkte, eilgang } = bahn;
    const schnitt = [], schnell = [];
    // Anzahl der Schnittsegmente vor jedem Segment (für die Simulation)
    this.schnitteDavor = new Uint32Array(eilgang.length + 1);
    for (let i = 0; i < eilgang.length; i++) {
      this.schnitteDavor[i + 1] = this.schnitteDavor[i] + (eilgang[i] ? 0 : 1);
      const ziel = eilgang[i] ? schnell : schnitt;
      ziel.push(punkte[i * 3], punkte[i * 3 + 1], punkte[i * 3 + 2], punkte[i * 3 + 3], punkte[i * 3 + 4], punkte[i * 3 + 5]);
    }
    const linie = (daten, farbe, deckkraft) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(daten, 3));
      return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: farbe, transparent: deckkraft < 1, opacity: deckkraft }));
    };
    this.gruppen.bahnen.add(linie(schnitt, 0x2f7bd8, 1));
    this.gruppen.bahnen.add(linie(schnell, 0xd85a30, 0.35));
    // bereits gefräster Teil (für die Simulation) – gleiche Segmente, nur teilweise gezeichnet
    this.fortschrittLinie = linie(schnitt, 0x1d9e55, 1);
    this.fortschrittLinie.geometry.setDrawRange(0, 0);
    this.fortschrittLinie.renderOrder = 1;
    this.fortschrittLinie.material.depthTest = false;
    this.gruppen.bahnen.add(this.fortschrittLinie);
  }

  baueFraeser(d) {
    this.leere('fraeser');
    const mat = new THREE.MeshStandardMaterial({ color: 0xb8c0ca, metalness: 0.6, roughness: 0.3 });
    const schneide = new THREE.Mesh(new THREE.CylinderGeometry(d / 2, d / 2, 12, 24), mat);
    schneide.rotation.x = Math.PI / 2;
    schneide.position.z = 6;
    const schaft = new THREE.Mesh(new THREE.CylinderGeometry(d / 2, d / 2, 25, 24), new THREE.MeshStandardMaterial({ color: 0x7a838e, metalness: 0.7 }));
    schaft.rotation.x = Math.PI / 2;
    schaft.position.z = 24;
    this.gruppen.fraeser.add(schneide, schaft);
  }

  /** Position der Simulation, t von 0 bis 1 */
  simuliere(t) {
    const bahn = this.bahn;
    if (!bahn) return 0;
    const n = bahn.eilgang.length;
    const zielzeit = t * bahn.dauer;
    // Segment über Zeit suchen
    let lo = 0, hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bahn.zeiten[mid + 1] < zielzeit) lo = mid + 1; else hi = mid;
    }
    const i = Math.min(lo, n - 1);
    const t0 = bahn.zeiten[i], t1 = bahn.zeiten[i + 1];
    const a = t1 > t0 ? Math.min(1, Math.max(0, (zielzeit - t0) / (t1 - t0))) : 1;
    const p = bahn.punkte;
    const x = p[i * 3] + (p[i * 3 + 3] - p[i * 3]) * a;
    const y = p[i * 3 + 1] + (p[i * 3 + 4] - p[i * 3 + 1]) * a;
    const z = p[i * 3 + 2] + (p[i * 3 + 5] - p[i * 3 + 2]) * a;
    this.gruppen.fraeser.visible = true;
    this.gruppen.fraeser.position.set(x, y, z);
    // gefräste Strecke grün einfärben
    this.fortschrittLinie.geometry.setDrawRange(0, this.schnitteDavor[i] * 2);
    return zielzeit;
  }

  versteckeFraeser() {
    this.gruppen.fraeser.visible = false;
    this.fortschrittLinie?.geometry.setDrawRange(0, 0);
  }

  blick(art, rohteil) {
    const r = rohteil ?? { x: 100, y: 100, z: 20 };
    const ziel = new THREE.Vector3(r.x / 2, r.y / 2, -r.z / 2);
    const abstand = Math.max(r.x, r.y, 60) * 1.9;
    const pos = {
      oben: new THREE.Vector3(ziel.x, ziel.y - 0.001, ziel.z + abstand * 1.2),
      vorne: new THREE.Vector3(ziel.x, ziel.y - abstand * 1.2, ziel.z + abstand * 0.15),
      schraeg: new THREE.Vector3(ziel.x - abstand * 0.55, ziel.y - abstand * 0.95, ziel.z + abstand * 0.75),
    }[art];
    this.kamera.position.copy(pos);
    this.steuerung.target.copy(ziel);
    this.steuerung.update();
  }
}
