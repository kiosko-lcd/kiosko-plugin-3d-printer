# kiosko-plugin-3d-printer

Your 3D printer on the panel: the print going on with its model, progress, time left and when it will be done, the layer and the temperatures, and the webcam. A full-screen alert when a print fails, and a reminder to take the part off when it is done. Klipper (Moonraker: Mainsail, Fluidd), OctoPrint and Bambu Lab in LAN mode, on your network, no cloud.

A plugin for [Kiosko](https://github.com/kiosko-lcd/kiosko), the widget mosaic for small USB LCD panels.

![Print](docs/job-bar.png)

## Install

In Kiosko, **Plugins → Install from npm** → `kiosko-plugin-3d-printer`, then restart Kiosko. Or from a terminal:

```sh
npm install --prefix ~/.config/kiosko/plugins kiosko-plugin-3d-printer
```

(macOS: `~/Library/Application Support/Kiosko/plugins`, Windows: `%APPDATA%\Kiosko\plugins`.)

## Requirements

A 3D printer reachable from this machine on your network, running one of:

- **Klipper** with **Moonraker** (what Mainsail and Fluidd talk to: MainsailOS, FluiddPi, KIAUH installs, Sonic Pad and K1 with root, Voron, RatRig…). Nothing to set up if this machine is in Moonraker's `trusted_clients` (the usual LAN range is); otherwise an API key.
- **OctoPrint** (OctoPi): an API key, made in *Settings → Application Keys*.
- **Bambu Lab** (X1, P1, A1, H2): the printer in **LAN only** mode, and on recent firmware **Developer mode** too (Bambu's *Authorization Control* turned third-party access off by default in 2025); its IP address, serial number and LAN access code, all on its screen.

## What it does on your machine

- **Internet**: none. It contacts the printers (and cameras) whose addresses you set in its options, on your network.

## Widgets

### Print — `3d-printer/job`

The print going on: the model, how far it is, how long is left and when it will be done, the layer and the temperatures. Finished, failed or paused, it takes its tile over until you see to it; free, it gives its turn to the tile's other widgets.

The model's picture is the slicer's thumbnail (PrusaSlicer, OrcaSlicer, SuperSlicer and Cura write them into the G-code; OctoPrint 2.0 reads them itself, 1.x with a thumbnail plugin), or the webcam when the file has none. Beside the words on a wide tile, above them on a square or tall one, and as a strip on a low bar:

![Print](docs/job.png) ![Finished](docs/job-finished.png)

![As a strip](docs/job-strip.png)

![Square](docs/job-square.png) ![Small](docs/job-small.png)

| Option | | Default |
|---|---|---|
| `picture` | `model` (the slicer's thumbnail, else the camera), `camera` or `none` | `model` |
| `showTemps` | Nozzle and bed temperatures under the bar | `true` |

What it shows, by what the printer is doing:

| | |
|---|---|
| Preparing | Heating (with the temperatures climbing), homing, levelling: the print has started, no plastic laid yet |
| Printing | The layer, the percentage, the time left and when it will be done, in the accent colour |
| Paused | In amber, with the printer's reason when it gives one (a filament runout, a Bambu HMS code); it keeps its tile |
| Finished | In green, how long it took and since when, and *Take the part off the bed*; it keeps its tile for *Show a finished print for* (30 min). A light sweeps along the bar when it has just finished |
| Cancelled | Dimmed, where it stopped, for the same time |
| Failed, Error | In red, with the printer's words (Klipper's error, a shutdown, OctoPrint's) |
| Free, Off | Nothing to show: the tile's other widgets take their turn (alone, it says *The printer is free* / *… is off*) |

### Printer camera — `3d-printer/camera`

The printer's webcam, a picture every 10 seconds while it prints (every minute otherwise), filling the tile, with a strip of how far the print is and how long is left. The camera Moonraker or OctoPrint have set up, or any address that answers with a JPEG.

![Printer camera](docs/camera.png)

| Option | | Default |
|---|---|---|
| `onlyWhilePrinting` | Only while a print goes on, or a finished one waits to be taken off; off: always | `true` |
| `showProgress` | The strip with the progress over the picture | `true` |

## Data source

### 3D printer — `3d-printer/status`

One **profile per printer** (Settings → Data sources → 3D printer → *Add profile*); each widget picks its printer. Read every 5 seconds while a widget shows it.

| Option | | |
|---|---|---|
| `kind` | `moonraker` (Klipper), `octoprint` or `bambu` | |
| `url` | The printer's address: its web page (`http://voron.local`), Moonraker's port (`http://voron.local:7125`), OctoPrint behind a path (`http://octopi.local/octoprint`); for Bambu Lab, its IP address | network |
| `apiKey` | OctoPrint's key; Moonraker's, only if it asks for one | secret |
| `serial` | Bambu Lab: the printer's serial number | |
| `accessCode` | Bambu Lab: the LAN access code | secret |
| `name` | What to call it on the panel; empty: its own name (Klipper's hostname, OctoPrint's title) or its address | |
| `camera` | *Advanced*: a snapshot address of your own (a JPEG); empty: the printer's webcam | network |
| `finishedMs` | How long a finished, cancelled or failed print stays on the panel (30 min) | |

The webcam: Moonraker's first enabled one (`/server/webcams`), OctoPrint's snapshot address. An address on `localhost` or `127.0.0.1` (OctoPrint's default, `http://127.0.0.1:8080/?action=snapshot`) is the printer's view of itself, which OctoPi and MainsailOS publish under `/webcam/` on their web server: that is where it is asked for. A user and password written in the camera's address are sent as basic auth, and never travel in the widgets' data.

## Alerts

Full screen, from the source (also with no widget, if you turn on **Watch for alerts without a widget** for the source in Settings → Data sources):

| | |
|---|---|
| **Print failed** (amber) | The print stopped on an error, with the printer's words |
| **Printer error** (amber) | Klipper shut down, OctoPrint lost its board: whatever the print |
| **Print finished** (blue) | For 15 minutes |

A print found already over when Kiosko starts is shown (while recent) but not announced.

## Tested against

- **OctoPrint 2.0.2** with its virtual printer, in Docker: a print heating, printing, paused and resumed, finished; another cancelled; the printer disconnected. Its own thumbnails (2.0) included.
- **Klipper v0.14 + Moonraker** (prind's images), in Docker: a printer with no motors and no heaters (Klipper's Linux-process MCU, `kinematics: none`) printing a PrusaSlicer-style file with a thumbnail and layer information, paused, finished, cancelled, failed on an error, and an emergency stop. Not tried: temperatures from real heaters (their fields are Klipper's documented ones), and Moonraker's job history, which stayed empty in that setup (its answer in the tests follows Moonraker's documentation).
- **Bambu Lab: not tried on a real printer.** The MQTT client was tried against a real MQTT broker (Aedes), with a stand-in for the printer's firmware sending reports in the shape the community has documented from P1 and X1 printers (a full report after `pushall`, then only what changes). Status only: the camera (RTSP on the X1, Bambu's own JPEG stream on the P1 and A1) and the model's thumbnail (inside the 3MF, over FTPS) are not read.
- PrusaLink (Prusa MK4, XL, Mini) is not supported yet.

The answers recorded from those servers are in `src/fixtures`; the unit tests replay them.

```sh
scripts/e2e.sh up                                                             # 127.0.0.1 only
node --conditions=source scripts/capture-octoprint.ts http://127.0.0.1:18080 KIOSKOE2ETESTKEY0123456789ABCDEF
node --conditions=source scripts/capture-moonraker.ts http://127.0.0.1:17125
node --conditions=source scripts/check-bambu-mqtt.ts 127.0.0.1 18883
scripts/e2e.sh down
```

## Keys and access codes

They are kept in the source's options (secret fields) and sent only to the printer they belong to: never in the widgets' data, the logs or the messages on the panel. The plugin talks only to the addresses you type (`network: user`); it runs no programs and reads no files but its own cache. A Bambu Lab printer's certificate is its own, signed by Bambu: the connection is encrypted but the certificate is not checked against the system's (it never would pass); the access code is the secret.

## Development

```sh
npm install
npm test          # node:test
npm run check     # TypeScript
npm run build     # dist/index.js, what Kiosko loads
node --conditions=source scripts/screenshots.ts   # docs/*.png
```

To try it in a running Kiosko without publishing: `kiosko plugins link .` and restart Kiosko.

Working on Kiosko and its plugins together: clone them side by side
(`kiosko/` and `kiosko-plugins/kiosko-plugin-3d-printer/`) and run `npm install` in
`kiosko/`; its workspaces link every plugin found in `../kiosko-plugins`.

## License

MIT. Klipper, Moonraker, Mainsail, Fluidd, OctoPrint, PrusaSlicer, OrcaSlicer and Bambu Lab are names of their owners; this plugin talks to their APIs and contains none of their code.
