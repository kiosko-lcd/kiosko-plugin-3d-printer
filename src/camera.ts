/**
 * `3d-printer/camera`: the printer's webcam, a snapshot every few seconds
 * while it prints (every minute otherwise), filling the tile, with a small
 * strip of how far the print is and how long is left. By default only
 * while there is a print to watch (going on, or just ended): a camera
 * pointed at an empty bed has nothing to show.
 */
import { defineWidget, drawEmpty, t, type Graphics, type Image } from '@kiosko/sdk';
import { demoCamera, demoStatus } from './demo.ts';
import { clamp, clipped, drawBar, drawMessage, drawPicture, lineHeight, MIN_PX, percent, phaseColor, type Ctx } from './draw.ts';
import { L } from './i18n.ts';
import { fill, FREE, IS_OFF, LEFT, NO_CAMERA, NO_PICTURE, PHASE, SET_UP } from './labels.ts';
import { loadSnapshot } from './pictures.ts';
import { STATUS } from './source.ts';
import { ACTIVE, ENDED, type PrinterData } from './types.ts';

export interface CameraData {
  img?: Image;
  /** When the picture was taken. */
  at?: number;
  /** Why there is none, in the camera's words. */
  error?: string;
  /** A print to watch: snapshots every few seconds. */
  watching: boolean;
}

export const cameraOptions = t.object({
  onlyWhilePrinting: t.boolean({
    default: true,
    label: L('Only while printing', 'Solo mientras imprime', 'Nur während des Drucks', '仅在打印时', '僅在列印時'),
    help: L(
      'While a print goes on, and while a finished one waits to be taken off. Off: always, a picture a minute when idle.',
      'Mientras haya una impresión en curso, y mientras una terminada espera a que la retires. Desactivado: siempre, una foto por minuto en reposo.',
      'Solange ein Druck läuft und solange ein fertiger darauf wartet, abgenommen zu werden. Aus: immer, im Leerlauf ein Bild pro Minute.',
      '打印进行中，以及完成后等待取下模型时。关闭：始终显示，空闲时每分钟一张。',
      '列印進行中，以及完成後等待取下模型時。關閉：一律顯示，閒置時每分鐘一張。',
    ),
  }),
  showProgress: t.boolean({
    default: true,
    label: L('Show the progress', 'Mostrar el progreso', 'Fortschritt anzeigen', '显示进度', '顯示進度'),
  }),
});
type CameraOptions = typeof cameraOptions.default;

const SNAP_MS = 10_000;
const IDLE_MS = 60_000;

const watching = (d: PrinterData | undefined) => !!d && (ACTIVE.includes(d.phase) || ENDED.includes(d.phase));

/** The strip at the bottom: phase, percentage, time left, and a thin bar. */
function strip(g: Graphics, ctx: Ctx, d: PrinterData): void {
  const { box, kit, theme, fmt } = ctx;
  const job = d.job;
  if (!job) return;
  const s = clamp(Math.round(Math.min(box.h * 0.075, box.w / 22)), MIN_PX, 22);
  const lh = lineHeight(ctx, s);
  const bh = Math.max(3, Math.round(s * 0.28));
  const h = lh + bh + Math.round(s * 0.9);
  if (h > box.h * 0.6) return;
  const y0 = box.y + box.h - h;
  const shade = g.createLinearGradient(0, y0 - h * 0.4, 0, box.y + box.h);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(0.35, 'rgba(0,0,0,0.55)');
  shade.addColorStop(1, 'rgba(0,0,0,0.8)');
  g.fillStyle = shade;
  g.fillRect(box.x, Math.max(box.y, y0 - h * 0.4), box.w, box.y + box.h - Math.max(box.y, y0 - h * 0.4));
  const pad = Math.round(s * 0.6);
  const done = d.phase === 'finished';
  const left = done || job.leftMs === undefined || !ACTIVE.includes(d.phase) ? '' : fill(ctx.t, LEFT, { d: fmt.duration(job.leftMs, { round: 'up' }) });
  const label = [ctx.t(PHASE[d.phase]), percent(ctx.locale, done ? 1 : (job.progress ?? 0), done)].join(' · ');
  const f = { size: s, family: theme.fonts.sansBold, color: '#f4f1ea' };
  const base = y0 + pad + s * 0.85;
  const lw = left ? kit.measureTracked(g, left, { ...f, family: theme.fonts.sans }) : 0;
  kit.drawTracked(g, kit.truncate(g, label, box.w - pad * 2 - (lw ? lw + pad : 0), f), box.x + pad, base, f);
  if (left && lw + pad * 3 < box.w * 0.7) kit.drawTracked(g, left, box.x + box.w - pad - lw, base, { ...f, family: theme.fonts.sans, color: 'rgba(244,241,234,0.85)' });
  // On the picture's own dark band, whatever the theme: e-ink's black would not show on it.
  const color = theme.id.startsWith('ink') ? f.color : phaseColor(ctx, d.phase);
  drawBar(g, ctx, { x: box.x + pad, y: box.y + box.h - pad * 0.7 - bh, w: box.w - pad * 2, h: bh }, done ? 1 : (job.progress ?? 0), color, 0, 'rgba(244,241,234,0.25)');
}

function render(g: Graphics, ctx: Ctx): void {
  const { box, theme } = ctx;
  const d = ctx.sources[STATUS] as PrinterData | undefined;
  const o = ctx.options as CameraOptions;
  if (!d) return;
  if (!d.configured) return drawMessage(g, ctx, ctx.t(SET_UP));
  const data = ctx.data as CameraData | undefined;
  const img = d.demo ? demoCamera(ctx.canvas, box.w, box.h, d.job?.progress ?? 0.6) : data?.img;
  if (!img) {
    if (!d.camera) return drawEmpty(g, ctx, ctx.t(NO_CAMERA));
    if (o.onlyWhilePrinting && !watching(d)) return drawEmpty(g, ctx, d.phase === 'offline' ? fill(ctx.t, IS_OFF, { name: d.name }) : ctx.t(FREE));
    return drawMessage(g, ctx, data?.error ? `${ctx.t(NO_PICTURE)}: ${data.error}` : ctx.t(NO_PICTURE));
  }
  clipped(g, box, () => {
    drawPicture(g, img, box, 'cover', 0, theme.colors.bg);
    if (o.showProgress && watching(d)) strip(g, ctx, d);
  });
}

export const camera = defineWidget<typeof cameraOptions, CameraData>({
  id: 'camera',
  name: L('Printer camera', 'Cámara de la impresora', 'Druckerkamera', '打印机摄像头', '印表機攝影機'),
  description: L(
    'The printer\'s webcam, a picture every few seconds while it prints, with how far the print is and how long is left. The camera Moonraker or OctoPrint have set up, or any address that answers with a JPEG.',
    'La cámara de la impresora, una foto cada pocos segundos mientras imprime, con por dónde va la impresión y cuánto queda. La cámara que tengan configurada Moonraker u OctoPrint, o cualquier dirección que responda con un JPEG.',
    'Die Webcam des Druckers, alle paar Sekunden ein Bild während des Drucks, mit Fortschritt und Restzeit. Die Kamera, die Moonraker oder OctoPrint eingerichtet haben, oder jede Adresse, die mit einem JPEG antwortet.',
    '打印机的摄像头，打印时每隔几秒一张画面，并显示打印进度和剩余时间。使用 Moonraker 或 OctoPrint 中设置的摄像头，或任何返回 JPEG 的地址。',
    '印表機的攝影機，列印時每隔幾秒一張畫面，並顯示列印進度和剩餘時間。使用 Moonraker 或 OctoPrint 中設定的攝影機，或任何回傳 JPEG 的位址。',
  ),
  icon: 'webcam',
  category: 'system',
  tags: ['3d printer', 'webcam', 'camera', 'klipper', 'octoprint'],
  chrome: 'bare',
  size: { min: { w: 160, h: 100 }, preferred: { w: 480, h: 360 } },
  sources: [STATUS],
  options: cameraOptions,
  fetchSize: true,
  intervalMs: SNAP_MS,
  timeoutMs: 15_000,
  intervalOf: ({ data }) => (data?.watching ? SNAP_MS : IDLE_MS),
  async fetch(ctx): Promise<CameraData> {
    const d = ctx.sources[STATUS] as PrinterData | undefined;
    const on = watching(d);
    if (!d?.configured || d.demo || !d.camera || (ctx.options.onlyWhilePrinting && !on)) return { watching: on };
    const size = ctx.size ? { width: Math.round(ctx.size.width * ctx.size.zoom), height: Math.round(ctx.size.height * ctx.size.zoom) } : { width: 960, height: 720 };
    try {
      const img = await loadSnapshot(ctx.canvas, d.camera, { signal: ctx.signal, size });
      return { img, at: ctx.now, watching: on };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err), watching: on };
    }
  },
  empty: ({ sources, options }) => {
    const d = sources[STATUS] as PrinterData | undefined;
    if (!d?.configured || d.demo) return false;
    return !d.camera || (options.onlyWhilePrinting && !watching(d));
  },
  idle: ({ sources }) => !watching(sources[STATUS] as PrinterData | undefined),
  render: (g, ctx) => render(g, ctx as Ctx),
  demo: ({ now, locale }) => ({ sources: { [STATUS]: demoStatus(now, locale) } }),
});
