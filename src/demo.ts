/**
 * Sample data for the gallery, the editor and the tests: a gearbox housing
 * two thirds printed, and the pictures a printer would give, drawn here:
 * the slicer's thumbnail of the model (a gear, in orange PETG, as slicers
 * render models) and the webcam's view of the bed with the part half done.
 * Nothing of anyone's: no logos, no real hosts.
 */
import { localize, type Canvas, type CanvasApi, type Graphics } from '@kiosko/sdk';
import { L } from './i18n.ts';
import type { PrinterData } from './types.ts';

const MIN = 60_000;

export function demoStatus(now: number, locale: string): PrinterData {
  const name = localize(L('Workshop', 'Taller', 'Werkstatt', '工作室', '工作室'), locale);
  return {
    configured: true,
    backend: 'moonraker',
    name,
    phase: 'printing',
    job: { name: 'gearbox_housing_PETG', progress: 0.62, startedAt: now - 128 * MIN, elapsedMs: 124 * MIN, leftMs: 72 * MIN, layer: 143, layers: 231 },
    nozzle: { now: 239.6, target: 240 },
    bed: { now: 80.1, target: 80 },
    camera: 'http://printer.example/webcam/?action=snapshot',
    at: now,
    demo: true,
  };
}

/* The model: a spur gear with a bore, extruded, seen from above at an angle. */

const PLASTIC = { top: [242, 140, 40], side: [196, 98, 22], dark: [120, 56, 10] } as const;
const rgb = (c: readonly number[], k = 1) => `rgb(${c.map((v) => Math.round(Math.min(255, v * k))).join(',')})`;

/** The gear's outline at angle `a` (radians): teeth as rounded trapezoids. */
function gearRadius(a: number, teeth: number, outer: number, root: number): number {
  const phase = ((a / (Math.PI * 2)) * teeth) % 1;
  const f = phase < 0.15 ? phase / 0.15 : phase < 0.45 ? 1 : phase < 0.6 ? 1 - (phase - 0.45) / 0.15 : 0;
  return root + (outer - root) * f;
}

/**
 * Draws the gear on `g` in `w` × `h`, `height` its extrusion (1 = whole,
 * less for a part still printing), centred at `cx`, `cy` with outer radius
 * `R`, squashed by `tilt` (how much of its top shows).
 */
function drawGear(g: Graphics, cx: number, cy: number, R: number, depth: number, tilt: number, light = 1): void {
  const teeth = 14;
  const root = R * 0.82;
  const bore = R * 0.3;
  const N = 280;
  const pt = (i: number, r?: number) => {
    const a = (i / N) * Math.PI * 2;
    const rr = r ?? gearRadius(a, teeth, R, root);
    return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * tilt] as const;
  };
  // Bottom (shadow of the side) and the side band, front half lit by angle.
  for (let i = 0; i < N; i++) {
    const [x0, y0] = pt(i);
    const [x1, y1] = pt(i + 1);
    const a = ((i + 0.5) / N) * Math.PI * 2;
    if (Math.sin(a) < -0.05) continue;
    const shade = 0.55 + 0.45 * Math.max(0, Math.cos(a - 0.9));
    g.fillStyle = rgb(PLASTIC.side, shade * light);
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.lineTo(x1, y1 + depth);
    g.lineTo(x0, y0 + depth);
    g.closePath();
    g.fill();
  }
  // The top, with its layer lines faintly, and the bore.
  g.beginPath();
  for (let i = 0; i <= N; i++) {
    const [x, y] = pt(i);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  const top = g.createLinearGradient(cx - R, cy - R * tilt, cx + R, cy + R * tilt);
  top.addColorStop(0, rgb(PLASTIC.top, 1.08 * light));
  top.addColorStop(1, rgb(PLASTIC.top, 0.86 * light));
  g.fillStyle = top;
  g.fill();
  // Infill seen through the top's lines: a few concentric rings, as a slicer's top layer shows.
  g.strokeStyle = rgb(PLASTIC.side, 0.9 * light);
  g.lineWidth = Math.max(0.6, R * 0.012);
  for (const k of [0.45, 0.6, 0.72]) {
    g.beginPath();
    g.ellipse(cx, cy, R * k, R * k * tilt, 0, 0, Math.PI * 2);
    g.stroke();
  }
  // The bore: dark inside, its far wall lit.
  g.beginPath();
  g.ellipse(cx, cy, bore, bore * tilt, 0, 0, Math.PI * 2);
  g.fillStyle = rgb(PLASTIC.dark, light);
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = rgb(PLASTIC.side, 0.75 * light);
  g.beginPath();
  g.ellipse(cx, cy - Math.min(depth, bore * 1.2) * 0.9, bore, bore * tilt, 0, Math.PI, Math.PI * 2);
  g.ellipse(cx, cy, bore, bore * tilt, 0, Math.PI * 2, Math.PI, true);
  g.fill();
  g.restore();
}

const cache = new Map<string, Canvas>();
function cached(key: string, make: () => Canvas): Canvas {
  let c = cache.get(key);
  if (!c) {
    if (cache.size > 24) cache.delete(cache.keys().next().value!);
    cache.set(key, (c = make()));
  }
  return c;
}

/** The slicer's thumbnail of the sample model, on a transparent background, `size` px square. */
export function demoModel(canvas: Pick<CanvasApi, 'createCanvas'>, size: number): Canvas {
  const s = Math.max(32, Math.min(400, Math.round(size)));
  return cached(`model-${s}`, () => {
    const c = canvas.createCanvas(s, s);
    const g = c.getContext('2d');
    // A soft shadow under it, as slicers draw on their bed.
    const sh = g.createRadialGradient(s / 2, s * 0.66, 0, s / 2, s * 0.66, s * 0.46);
    sh.addColorStop(0, 'rgba(0,0,0,0.35)');
    sh.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sh;
    g.fillRect(0, 0, s, s);
    drawGear(g, s / 2, s * 0.44, s * 0.4, s * 0.16, 0.55);
    return c;
  });
}

/**
 * The webcam's view: the bed in perspective under a light, the part
 * printed to `progress` of its height, the hotend over it. `w` × `h` px.
 */
export function demoCamera(canvas: Pick<CanvasApi, 'createCanvas'>, w: number, h: number, progress: number): Canvas {
  const W = Math.max(64, Math.min(1280, Math.round(w)));
  const H = Math.max(48, Math.min(960, Math.round(h)));
  const p = Math.round(Math.max(0.05, Math.min(1, progress)) * 20) / 20;
  return cached(`cam-${W}x${H}-${p}`, () => {
    const c = canvas.createCanvas(W, H);
    const g = c.getContext('2d');
    // The enclosure: dark, lit from above.
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#2a2d33');
    bg.addColorStop(0.55, '#16181c');
    bg.addColorStop(1, '#0c0d10');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    const u = Math.min(W / 4, H / 3);
    const cx = W / 2;
    const bedY = H * 0.62;
    // The bed: a textured plate in perspective.
    const near = u * 2.3;
    const far = u * 1.55;
    const depth = u * 0.85;
    g.beginPath();
    g.moveTo(cx - far, bedY - depth);
    g.lineTo(cx + far, bedY - depth);
    g.lineTo(cx + near, bedY + depth * 0.9);
    g.lineTo(cx - near, bedY + depth * 0.9);
    g.closePath();
    const plate = g.createLinearGradient(0, bedY - depth, 0, bedY + depth);
    plate.addColorStop(0, '#5a4a2c');
    plate.addColorStop(1, '#3b311e');
    g.fillStyle = plate;
    g.fill();
    // Its speckle (a textured sheet), seeded so every frame is the same.
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.fillStyle = 'rgba(255,230,170,0.08)';
    for (let i = 0; i < 260; i++) {
      const t = rnd();
      const y = bedY - depth + t * depth * 1.9;
      const half = far + (near - far) * t;
      const x = cx - half + rnd() * half * 2;
      g.fillRect(x, y, Math.max(1, u * 0.012), Math.max(1, u * 0.012));
    }
    // The part, printed so far: the gear, `p` of its height.
    const R = u * 0.78;
    const full = u * 0.5;
    const made = full * p;
    g.save();
    g.translate(0, -made);
    drawGear(g, cx, bedY + u * 0.05, R, made, 0.42, 0.95);
    g.restore();
    // The gantry behind, then the toolhead just over the part: a dark shroud, its fan, a brass nozzle.
    const topY = bedY + u * 0.05 - made;
    const hx = cx + R * 0.3;
    const bw = u * 0.7;
    const bh = u * 0.62;
    const by = topY - u * 0.1 - bh;
    const rail = g.createLinearGradient(0, by + bh * 0.18, 0, by + bh * 0.42);
    rail.addColorStop(0, '#4a4e56');
    rail.addColorStop(1, '#22252a');
    g.fillStyle = rail;
    g.fillRect(0, by + bh * 0.18, W, bh * 0.24);
    const shroud = g.createLinearGradient(hx - bw / 2, 0, hx + bw / 2, 0);
    shroud.addColorStop(0, '#2c2f35');
    shroud.addColorStop(0.5, '#3a3e45');
    shroud.addColorStop(1, '#1f2126');
    g.fillStyle = shroud;
    g.beginPath();
    g.roundRect(hx - bw / 2, by, bw, bh, u * 0.08);
    g.fill();
    // The fan: a ring and its hub, blades as faint spokes.
    const fr = bw * 0.3;
    const fy = by + bh * 0.48;
    g.fillStyle = '#16181b';
    g.beginPath();
    g.arc(hx, fy, fr, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#3b3f46';
    g.lineWidth = Math.max(1, fr * 0.12);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      g.beginPath();
      g.moveTo(hx + Math.cos(a) * fr * 0.3, fy + Math.sin(a) * fr * 0.3);
      g.lineTo(hx + Math.cos(a + 0.5) * fr * 0.9, fy + Math.sin(a + 0.5) * fr * 0.9);
      g.stroke();
    }
    g.fillStyle = '#2a2d33';
    g.beginPath();
    g.arc(hx, fy, fr * 0.3, 0, Math.PI * 2);
    g.fill();
    // The part-cooling duct's blue glow on the plastic, and the nozzle.
    g.fillStyle = '#c99a3c';
    g.beginPath();
    g.moveTo(hx - u * 0.07, by + bh);
    g.lineTo(hx + u * 0.07, by + bh);
    g.lineTo(hx, topY - u * 0.015);
    g.closePath();
    g.fill();
    const vig = g.createRadialGradient(cx, H * 0.45, Math.min(W, H) * 0.2, cx, H * 0.5, Math.max(W, H) * 0.75);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = vig;
    g.fillRect(0, 0, W, H);
    return c;
  });
}
