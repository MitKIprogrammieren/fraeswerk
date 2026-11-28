// Die drei unterstützten Makera-Maschinen. Werte aus den Herstellerangaben
// und den Kiri:Moto-Profilen „Makera.Carvera“ / „Makera.Carvera.Air“.

export const MASCHINEN = {
  carvera: {
    name: 'Makera Carvera',
    x: 360, y: 240, z: 140,
    drehzahl: 15000,
    wechsler: true,
    usb: true,
    spindelStart: ['M3 S{spindle}'],
  },
  air: {
    name: 'Makera Carvera Air',
    x: 300, y: 200, z: 130,
    drehzahl: 13000,
    wechsler: false,
    usb: true,
    spindelStart: ['M3 S{spindle}', 'G4 P4'],
  },
  z1: {
    name: 'Makera Z1',
    x: 200, y: 200, z: 100,
    drehzahl: 13000,
    wechsler: false,
    usb: false,
    spindelStart: ['M3 S{spindle}', 'G4 P4'],
  },
};

/** Geräteprofil im Format von Kiri:Moto */
export function kiriGeraet(schluessel) {
  const m = MASCHINEN[schluessel];
  return {
    mode: 'CAM',
    internal: 0,
    bedHeight: 2.5,
    bedWidth: m.x,
    bedDepth: m.y,
    maxHeight: m.z,
    originCenter: false,
    spindleMax: m.drehzahl,
    gcodePre: [
      '; Erstellt mit Fräswerk für ' + m.name,
      'G21 ; Millimeter',
      'G90 ; absolute Koordinaten',
      'G0 F2000',
      'G1 F1000',
    ],
    gcodePost: ['M5 ; Spindel aus', 'G0 F4000', 'G1 F1000', 'M30 ; Programmende'],
    gcodeDwell: ['G4 P{time} ; {time} ms warten'],
    gcodeSpindle: m.spindelStart,
    gcodeChange: ["M6 T{tool} ; Werkzeug '{tool_name}'"],
    gcodeFExt: 'nc',
    gcodeSpace: true,
    gcodeStrip: false,
    deviceName: m.name,
    useLaser: false,
  };
}
