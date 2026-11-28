// 3D-Ansicht: Maschinenbett, Rohteil, Modell, Fräsbahnen, Materialabtrag und Fräser.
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
    this.zeichner.localClippingEnabled = true;
    behaelter.appendChild(this.zeichner.domElement);
    this.steuerung = new OrbitControls(this.kamera, this.zeichner.domElement);
    this.steuerung.enableDamping = true;

    this.szene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const sonne = new THREE.DirectionalLight(0xffffff, 1.6);
    sonne.position.set(200, -300, 500);
    this.szene.add(sonne);

    // Schnittansicht: alles vor dieser Ebene wird ausgeblendet
    this.schnittEbene = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.schnittAn = false;

    this.gruppen = {};
    for (const n of ['bett', 'rohteil', 'modell', 'hinterschnitt', 'material', 'bahnen', 'markierung', 'fraeser']) {
      this.gruppen[n] = new THREE.Group();
      this.szene.add(this.gruppen[n]);
    }
    this.baueFraeser({ d: 3.175, schneide: 12, ausspannung: 20, halter: 20 });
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

  zeige(name, an) {
    this.gruppen[name].visible = an;
  }

  /** Material, das von der Schnittansicht betroffen ist */
  schnittfaehig(material) {
    material.clippingPlanes = this.schnittAn ? [this.schnittEbene] : [];
    material.clipShadows = true;
    (this.schnittMaterialien ??= new Set()).add(material);
    return material;
  }

  setzeSchnitt(an, rohteil) {
    this.schnittAn = an;
    // Ebene durch die Rohteilmitte, Blick von vorne in den Schnitt
    this.schnittEbene.set(new THREE.Vector3(0, 1, 0), -(rohteil?.y ?? 0) / 2);
    for (const m of this.schnittMaterialien ?? []) {
      m.clippingPlanes = an ? [this.schnittEbene] : [];
      m.needsUpdate = true;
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
    const groesse = Math.max(maschine.x, maschine.y);
    const raster = new THREE.GridHelper(groesse, groesse / 10, 0xc3cad3, 0xccd2da);
    raster.rotation.x = Math.PI / 2;
    raster.position.set(ox + groesse / 2, oy + groesse / 2, oz);
    raster.material.transparent = true;
    raster.material.opacity = 0.6;
    this.gruppen.bett.add(raster);
    const umriss = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(maschine.x, maschine.y, 0.01)),
      new THREE.LineBasicMaterial({ color: 0x8a95a3 }),
    );
    umriss.position.copy(bett.position);
    this.gruppen.bett.add(umriss);
    const achsen = new THREE.AxesHelper(25);
    achsen.position.set(0, 0, 0.1);
    this.gruppen.bett.add(achsen);
  }

  zeigeRohteil(r) {
    this.leere('rohteil');
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(r.x, r.y, r.z),
      this.schnittfaehig(new THREE.MeshStandardMaterial({ color: 0xc89c62, transparent: true, opacity: 0.25, depthWrite: false })),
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
    const netz = new THREE.Mesh(g, this.schnittfaehig(new THREE.MeshStandardMaterial({ color: 0x6f8fb5, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide })));
    netz.position.set(rohteil.x / 2, rohteil.y / 2, -groesse.z);
    this.gruppen.modell.add(netz);
  }

  /** Von oben unerreichbare Bereiche rot einzeichnen */
  zeigeHinterschnitt(ergebnis, groesse, rohteil) {
    this.leere('hinterschnitt');
    if (!ergebnis?.zellen.length) return;
    const zellen = ergebnis.zellen;
    const r = ergebnis.raster;
    const netz = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      this.schnittfaehig(new THREE.MeshStandardMaterial({ color: 0xe24b4a, transparent: true, opacity: 0.55, depthWrite: false })),
      zellen.length,
    );
    const m = new THREE.Matrix4();
    zellen.forEach((z, i) => {
      const hoehe = Math.max(0.05, z.oben - z.unten);
      m.makeScale(r, r, hoehe);
      m.setPosition(z.x + rohteil.x / 2, z.y + rohteil.y / 2, (z.oben + z.unten) / 2 - groesse.z);
      netz.setMatrixAt(i, m);
    });
    this.gruppen.hinterschnitt.add(netz);
  }

  /** Fräsbahnen, je Arbeitsschritt eine eigene Gruppe zum Ein- und Ausblenden */
  zeigeBahnen(bahn) {
    this.leere('bahnen');
    this.bahn = bahn;
    this.abschnittGruppen = [];
    if (!bahn) return;
    const { punkte, eilgang, abschnittVon, abschnitte } = bahn;
    const linie = (daten, farbe, deckkraft) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(daten, 3));
      return new THREE.LineSegments(g, this.schnittfaehig(new THREE.LineBasicMaterial({ color: farbe, transparent: deckkraft < 1, opacity: deckkraft })));
    };
    const farben = [0x2f7bd8, 0x7f77dd, 0x1d9e75, 0xd4537e, 0xba7517];
    const alleSchnitte = [];
    this.schnitteDavor = new Uint32Array(eilgang.length + 1);
    for (const ab of abschnitte) {
      const schnitt = [], schnell = [];
      for (let i = ab.von; i < ab.bis; i++) {
        const ziel = eilgang[i] ? schnell : schnitt;
        const s = [punkte[i * 3], punkte[i * 3 + 1], punkte[i * 3 + 2], punkte[i * 3 + 3], punkte[i * 3 + 4], punkte[i * 3 + 5]];
        ziel.push(...s);
      }
      const g = new THREE.Group();
      g.add(linie(schnitt, farben[ab.index % farben.length], 1));
      g.add(linie(schnell, 0xd85a30, 0.35));
      this.abschnittGruppen[ab.index] = g;
      this.gruppen.bahnen.add(g);
    }
    for (let i = 0; i < eilgang.length; i++) {
      this.schnitteDavor[i + 1] = this.schnitteDavor[i] + (eilgang[i] ? 0 : 1);
      if (!eilgang[i]) alleSchnitte.push(punkte[i * 3], punkte[i * 3 + 1], punkte[i * 3 + 2], punkte[i * 3 + 3], punkte[i * 3 + 4], punkte[i * 3 + 5]);
    }
    // bereits gefahrene Strecke (grün), wird in der Simulation teilweise gezeichnet
    this.fortschrittLinie = linie(alleSchnitte, 0x1d9e55, 1);
    this.fortschrittLinie.geometry.setDrawRange(0, 0);
    this.fortschrittLinie.renderOrder = 1;
    this.gruppen.bahnen.add(this.fortschrittLinie);
    void abschnittVon;
  }

  zeigeAbschnitt(index, an) {
    if (this.abschnittGruppen?.[index]) this.abschnittGruppen[index].visible = an;
  }

  /** Höhenfeld des Materials als Fläche mit Seitenwänden */
  zeigeMaterial(feld) {
    this.leere('material');
    this.feld = feld;
    if (!feld) return;
    const { nx, ny, zelle, z: tiefe } = feld;
    const oben = nx * ny;
    const rand = 2 * (nx + ny) - 4; // Randpunkte unten für die Seitenwände
    const pos = new Float32Array((oben + rand) * 3);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const o = (j * nx + i) * 3;
      pos[o] = Math.min(i * zelle, feld.x); pos[o + 1] = Math.min(j * zelle, feld.y); pos[o + 2] = 0;
    }
    const index = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      index.push(a, b, d, a, d, c);
    }
    // Rand im Uhrzeigersinn ablaufen und nach unten verbinden
    const randOben = [];
    for (let i = 0; i < nx; i++) randOben.push(i);
    for (let j = 1; j < ny; j++) randOben.push(j * nx + nx - 1);
    for (let i = nx - 2; i >= 0; i--) randOben.push((ny - 1) * nx + i);
    for (let j = ny - 2; j > 0; j--) randOben.push(j * nx);
    randOben.forEach((v, k) => {
      const u = oben + k;
      pos[u * 3] = pos[v * 3]; pos[u * 3 + 1] = pos[v * 3 + 1]; pos[u * 3 + 2] = -tiefe;
    });
    for (let k = 0; k < randOben.length; k++) {
      const a = randOben[k], b = randOben[(k + 1) % randOben.length];
      const c = oben + k, d = oben + ((k + 1) % randOben.length);
      index.push(a, c, d, a, d, b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    this.materialRand = randOben;
    this.materialNetz = new THREE.Mesh(g, this.schnittfaehig(new THREE.MeshStandardMaterial({ color: 0xd2a96e, roughness: 0.8, side: THREE.DoubleSide, flatShading: false })));
    this.gruppen.material.add(this.materialNetz);
  }

  setzeMaterial(h) {
    if (!this.materialNetz) return;
    const pos = this.materialNetz.geometry.attributes.position;
    const a = pos.array;
    for (let k = 0; k < h.length; k++) a[k * 3 + 2] = h[k];
    pos.needsUpdate = true;
    const jetzt = performance.now();
    // Normalen kosten Zeit – höchstens etwa zehnmal pro Sekunde neu berechnen
    if (!this.letzteNormalen || jetzt - this.letzteNormalen > 100) {
      this.materialNetz.geometry.computeVertexNormals();
      this.letzteNormalen = jetzt;
    } else {
      clearTimeout(this.normalenZeit);
      this.normalenZeit = setTimeout(() => this.materialNetz?.geometry.computeVertexNormals(), 120);
    }
  }

  /** Fräser mit Schaft und Spannzange in echten Maßen */
  baueFraeser(w) {
    this.leere('fraeser');
    const r = w.d / 2;
    const stahl = new THREE.MeshStandardMaterial({ color: 0xb8c0ca, metalness: 0.6, roughness: 0.3 });
    const schneide = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w.schneide, 24), stahl);
    schneide.rotation.x = Math.PI / 2;
    schneide.position.z = w.schneide / 2;
    const schaftLaenge = Math.max(0.1, w.ausspannung - w.schneide);
    const schaft = new THREE.Mesh(new THREE.CylinderGeometry(r, r, schaftLaenge, 24), new THREE.MeshStandardMaterial({ color: 0x8f98a3, metalness: 0.7 }));
    schaft.rotation.x = Math.PI / 2;
    schaft.position.z = w.schneide + schaftLaenge / 2;
    const zange = new THREE.Mesh(
      new THREE.CylinderGeometry(w.halter / 2, w.halter / 2 * 0.8, 18, 32),
      new THREE.MeshStandardMaterial({ color: 0x5f5e5a, metalness: 0.5, roughness: 0.4, transparent: true, opacity: 0.85 }),
    );
    zange.rotation.x = Math.PI / 2;
    zange.position.z = w.ausspannung + 9;
    this.gruppen.fraeser.add(schneide, schaft, zange);
  }

  setzeFraeser(x, y, z) {
    this.gruppen.fraeser.visible = true;
    this.gruppen.fraeser.position.set(x, y, z);
  }

  setzeFortschritt(segment) {
    this.fortschrittLinie?.geometry.setDrawRange(0, (this.schnitteDavor?.[Math.max(0, Math.floor(segment))] ?? 0) * 2);
  }

  versteckeFraeser() {
    this.gruppen.fraeser.visible = false;
    this.fortschrittLinie?.geometry.setDrawRange(0, 0);
  }

  /** Kollisionsstelle markieren */
  markiere(x, y, z) {
    this.leere('markierung');
    if (x === undefined) return;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4, 0.5, 8, 32), new THREE.MeshBasicMaterial({ color: 0xe24b4a, depthTest: false }));
    ring.position.set(x, y, z);
    ring.renderOrder = 5;
    this.gruppen.markierung.add(ring);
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
