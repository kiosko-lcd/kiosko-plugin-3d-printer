#!/bin/sh
# Real printers' software in Docker, for scripts/capture-*.ts and check-bambu-mqtt.ts. 127.0.0.1 only.
#   scripts/e2e.sh up     OctoPrint (virtual printer) on :18080, Klipper + Moonraker on :17125, an MQTT broker on :18883
#   scripts/e2e.sh down   stops them and removes what they wrote
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=${KIOSKO_E2E_DIR:-${TMPDIR:-/tmp}/kiosko-3d-printer-e2e}
case "${1:-}" in
up)
  mkdir -p "$work/octoprint/octoprint" "$work/klipper/config" "$work/klipper/run" "$work/klipper/gcodes" "$work/klipper/logs" "$work/klipper/database" "$work/mqtt"
  chmod -R 777 "$work"
  cp "$here/e2e/octoprint/"*.yaml "$work/octoprint/octoprint/"
  cp "$here/e2e/klipper/"* "$work/klipper/config/"
  cp "$here/e2e/broker.mjs" "$work/mqtt/"
  docker run -d --name kiosko-e2e-octoprint -p 127.0.0.1:18080:80 -v "$work/octoprint:/octoprint" octoprint/octoprint:latest
  # Klipper's Linux-process MCU must run beside klippy (it talks over a pty); the image that has it lends its binary.
  docker create --name kiosko-e2e-hostmcu mkuf/klipper:latest-hostmcu >/dev/null
  docker cp kiosko-e2e-hostmcu:/usr/local/bin/klipper_mcu "$work/klipper/config/klipper_mcu"
  docker rm kiosko-e2e-hostmcu >/dev/null
  docker network create kiosko-e2e-klipper >/dev/null 2>&1 || true
  m="-v $work/klipper/config:/opt/printer_data/config -v $work/klipper/run:/opt/printer_data/run -v $work/klipper/gcodes:/opt/printer_data/gcodes -v $work/klipper/logs:/opt/printer_data/logs -v $work/klipper/database:/opt/printer_data/database"
  # shellcheck disable=SC2086
  docker run -d --name kiosko-e2e-klippy --network kiosko-e2e-klipper -u 0 $m --entrypoint sh mkuf/klipper:latest -c \
    '/opt/printer_data/config/klipper_mcu -I /opt/printer_data/run/klipper_host_mcu.tty & sleep 1; exec /opt/venv/bin/python klipper/klippy/klippy.py -I printer_data/run/klipper.tty -a printer_data/run/klipper.sock printer_data/config/printer.cfg -l printer_data/logs/klippy.log'
  # shellcheck disable=SC2086
  docker run -d --name kiosko-e2e-moonraker --network kiosko-e2e-klipper -u 0 -p 127.0.0.1:17125:7125 $m mkuf/moonraker:latest
  docker run -d --name kiosko-e2e-mqtt -p 127.0.0.1:18883:1883 -v "$work/mqtt:/app" -w /app node:24-alpine sh -c 'npm i --no-audit --no-fund aedes@1 >/dev/null 2>&1 && node broker.mjs'
  echo "OctoPrint http://127.0.0.1:18080 (key KIOSKOE2ETESTKEY0123456789ABCDEF), Moonraker http://127.0.0.1:17125, MQTT 127.0.0.1:18883 (bblp / 12345678)"
  ;;
down)
  docker rm -f -v kiosko-e2e-octoprint kiosko-e2e-klippy kiosko-e2e-moonraker kiosko-e2e-mqtt >/dev/null 2>&1 || true
  docker network rm kiosko-e2e-klipper >/dev/null 2>&1 || true
  rm -rf "$work"
  ;;
*)
  echo "usage: $0 up|down" >&2
  exit 2
  ;;
esac
