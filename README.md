# Fräswerk

Einfache Windows-App für Makera-Fräsen: **Modell laden → Fräsen einrichten → Fräsen**.
Fräswerk ersetzt für alltägliche Aufträge Makera Studio und läuft mit

| Maschine | Arbeitsbereich | Verbindung |
|---|---|---|
| Makera Carvera | 360 × 240 × 140 mm | WLAN, USB |
| Makera Carvera Air | 300 × 200 × 130 mm | WLAN, USB |
| Makera Z1 | 200 × 200 × 100 mm | WLAN |

## Herunterladen

Unter **Releases → „Fräswerk – neueste Version“** liegt `Fraeswerk-Setup.exe`. Herunterladen, ausführen, fertig.
Windows SmartScreen meldet sich beim ersten Start, weil die App nicht signiert ist: „Weitere Informationen → Trotzdem ausführen“.

## Web-Version (Werk auf dem NUC)

Fräswerk läuft auch im Browser – von jedem Gerät im Heimnetz. Ein kleiner Rust-Server (`server/`) liefert die
Oberfläche aus und übernimmt die Verbindung zur Maschine, weil ein Browser selbst keine Maschinen suchen und
keine TCP-Verbindungen aufbauen darf. Stack auf dem NUC:

```yaml
name: fraeswerk
services:
  fraeswerk:
    build:
      context: https://github.com/MitKIprogrammieren/fraeswerk.git#main
    image: fraeswerk:lokal
    network_mode: host        # nötig für die Maschinensuche (UDP-Rundruf Port 3333)
    environment:
      - PORT=8071
      - TZ=Europe/Berlin
    init: true
    restart: unless-stopped
```

Danach unter `http://<NUC>:8071` öffnen. Die Web-Version verbindet nur über WLAN, USB gibt es in der Windows-App.

## So geht's

1. **Modell** – STEP, STL, 3MF oder OBJ hineinziehen, Maschine wählen, bei Bedarf kippen/drehen und das Rohteil eintragen.
   Das Modell liegt mittig im Rohteil, seine Oberseite bündig mit der Oberkante.
2. **Einrichten** – Material, Bearbeitungen (Planen, Schruppen, Schlichten, Ausschneiden), Fräser und Qualität wählen,
   dann „Fräsbahnen berechnen“. Die Vorschau zeigt Schnitte blau und Eilgänge orange, „Simulieren“ spielt den Ablauf ab.
3. **Fräsen** – Maschine im WLAN suchen (oder IP bzw. USB wählen) und verbinden. Fräser an die
   **vordere linke Ecke auf der Oberkante** des Rohteils fahren, „X/Y hier = 0“ und „Z hier = 0“ drücken,
   dann „Hochladen und starten“. Pause, Fortsetzen und Abbrechen gehen jederzeit.

**Prüfungen vor dem Fräsen:**
- *Hinterschnitt-Erkennung* (Schritt 1): Bereiche, die eine 3-Achs-Fräse von oben nicht erreicht, werden rot markiert. Fräswerk probiert alle sechs Lagen durch und schlägt die beste vor.
- *Kollisionsprüfung* (Schritt 2): Materialabtrag wird simuliert. Gemeldet wird, wenn die Spannzange das Werkstück trifft, der Fräser tiefer eintaucht als seine Schneide lang ist oder ein Eilgang durch Material fährt. Die Fräser-Maße (Schneide, Ausspannlänge, Spannzangen-Ø) trägst du einmal ein.
- *Arbeitsschritte*: jeder Schritt einzeln ein-/ausblendbar und simulierbar, Bewegung für Bewegung oder Ebene für Ebene (Pfeiltasten, mit Umschalt ebenenweise), mit Schnittansicht.

Bei der Carvera entspricht die T-Nummer des Fräsers dem Platz im Werkzeugwechsler. Carvera Air und Z1 halten beim
Werkzeugwechsel an.

> Die Schnittwerte sind vorsichtige Startwerte. Bei neuem Material lieber erst an einem Reststück testen.

## Aufbau

- `src/` – Oberfläche (Vite, three.js): `cam.js` steuert den CAM-Kern, `ansicht.js` die 3D-Ansicht, `gcode.js` Vorschau und Zeitschätzung
- `src-tauri/` – Windows-App (Tauri 2, Rust)
- `server/` – Web-Version: liefert die Oberfläche aus, REST unter `/api`, Ereignisse per WebSocket
- `crates/maschine/` – gemeinsamer Maschinenteil für App und Server:
  - Suche per UDP-Rundruf auf Port 3333, Verbindung per TCP 2222 oder USB-seriell (115200 Baud)
  - erkennt selbst, ob die Maschine das klassische Smoothieware-Textprotokoll oder das neue Makera-Rahmenprotokoll spricht
  - Upload per XMODEM (Block 0 = MD5) bzw. gerahmter Dateiübertragung, Start mit `play`
- `scripts/kiri-holen.sh` – holt den CAM-Kern [Kiri:Moto](https://github.com/GridSpace/grid-apps) in fester Version
- `tests/cam-test.mjs` – erzeugt im Browser G-Code für alle drei Maschinen und prüft ihn

### Selbst bauen

```bash
npm ci
bash scripts/kiri-holen.sh      # CAM-Kern nach public/lib
npm run tauri build             # Setup unter src-tauri/target/release/bundle/nsis
```

Der GitHub-Workflow `bauen.yml` macht das bei jedem Push automatisch und veröffentlicht das Setup.

## Danke

- [Kiri:Moto / grid-apps](https://github.com/GridSpace/grid-apps) von Stewart Allen (MIT) – CAM-Kern
- [occt-import-js](https://github.com/kovacsv/occt-import-js) (LGPL-2.1, OpenCascade) – STEP/IGES-Import, als eigene WebAssembly-Datei eingebunden
- [carve-control](https://github.com/GridSpace/carve-control) (MIT) und der
  [Carvera Community Controller](https://github.com/Carvera-Community/Carvera_Controller) – Beschreibung des Maschinenprotokolls

Fräswerk ist kein Produkt von Makera.
