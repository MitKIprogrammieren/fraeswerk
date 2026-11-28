// Lädt STL, 3MF und OBJ und liefert ein Dreiecksnetz (Z zeigt nach oben).
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';

/** Liest eine Datei und gibt die Eckpunkte aller Dreiecke als Float32Array zurück. */
export async function ladeDatei(datei) {
  const endung = datei.name.split('.').pop().toLowerCase();
  const puffer = await datei.arrayBuffer();
  let objekt;
  if (endung === 'stl') {
    objekt = new THREE.Mesh(new STLLoader().parse(puffer));
  } else if (endung === '3mf') {
    objekt = new ThreeMFLoader().parse(puffer);
  } else if (endung === 'obj') {
    objekt = new OBJLoader().parse(new TextDecoder().decode(puffer));
  } else if (['step', 'stp', 'iges', 'igs'].includes(endung)) {
    return ladeCad(puffer, endung);
  } else {
    throw new Error('Dieses Dateiformat kenne ich nicht. Bitte STEP, STL, 3MF oder OBJ nehmen.');
  }
  objekt.updateMatrixWorld(true);

  const teile = [];
  objekt.traverse((k) => {
    if (!k.isMesh || !k.geometry?.attributes?.position) return;
    let g = k.geometry.index ? k.geometry.toNonIndexed() : k.geometry.clone();
    g.applyMatrix4(k.matrixWorld);
    teile.push(g.attributes.position.array);
  });
  const anzahl = teile.reduce((s, t) => s + t.length, 0);
  if (anzahl < 9) throw new Error('In der Datei wurde kein 3D-Körper gefunden.');
  const ecken = new Float32Array(anzahl);
  let o = 0;
  for (const t of teile) { ecken.set(t, o); o += t.length; }
  return ecken;
}

let occt = null;

/** STEP/IGES über OpenCascade (occt-import-js, LGPL) in Dreiecke umwandeln – wird erst bei Bedarf geladen */
async function ladeCad(puffer, endung) {
  if (!occt) {
    const [{ default: start }, { default: wasmAdresse }] = await Promise.all([
      import('occt-import-js'),
      import('occt-import-js/dist/occt-import-js.wasm?url'),
    ]);
    occt = await start({ locateFile: () => wasmAdresse });
  }
  const daten = new Uint8Array(puffer);
  const fein = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0005, angularDeflection: 0.2 };
  const r = endung.startsWith('i') ? occt.ReadIgesFile(daten, fein) : occt.ReadStepFile(daten, fein);
  if (!r?.success || !r.meshes?.length) throw new Error('Die CAD-Datei ließ sich nicht lesen.');
  let anzahl = 0;
  for (const m of r.meshes) anzahl += m.index.array.length * 3;
  const ecken = new Float32Array(anzahl);
  let o = 0;
  for (const m of r.meshes) {
    const p = m.attributes.position.array;
    for (const i of m.index.array) {
      ecken[o++] = p[i * 3]; ecken[o++] = p[i * 3 + 1]; ecken[o++] = p[i * 3 + 2];
    }
  }
  return ecken;
}

/** Dreht/skaliert die Eckpunkte und legt das Modell mit Mitte auf X/Y = 0 und Unterseite auf Z = 0. */
export function bereite(ecken, drehung, skalierung) {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(drehung.x, drehung.y, drehung.z, 'XYZ'));
  m.premultiply(new THREE.Matrix4().makeScale(skalierung, skalierung, skalierung));
  const aus = new Float32Array(ecken.length);
  const v = new THREE.Vector3();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ecken.length; i += 3) {
    v.set(ecken[i], ecken[i + 1], ecken[i + 2]).applyMatrix4(m);
    aus[i] = v.x; aus[i + 1] = v.y; aus[i + 2] = v.z;
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], aus[i + k]);
      max[k] = Math.max(max[k], aus[i + k]);
    }
  }
  const mitte = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
  for (let i = 0; i < aus.length; i += 3) {
    aus[i] -= mitte[0]; aus[i + 1] -= mitte[1]; aus[i + 2] -= mitte[2];
  }
  return {
    ecken: aus,
    groesse: { x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] },
    dreiecke: aus.length / 9,
  };
}
