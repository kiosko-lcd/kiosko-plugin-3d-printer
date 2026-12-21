/**
 * `3d-printer/job`: the print going on, at a glance. The model's picture
 * (the slicer's thumbnail, or the webcam when there is none), its name,
 * what the printer is doing, how far it is, how long is left and when it
 * will be done, the layer and the temperatures. Beside the picture on a
 * wide tile, under it on a square or tall one, without it on a small one.
 *
 * Finished, it asks for the part to be taken off (and takes its tile over)
 * for as long as the printer's source says; failed or paused, it says so in
 * the colour of what needs the user. Free, it has nothing to show and gives
 * its turn to the tile's other widgets.
 */
import { defineWidget, drawEmpty, t, type Canvas, type Graphics, type Image } from '@kiosko/sdk';
import { demoCamera, demoModel, demoStatus } from './demo.ts';
import { clamp, clipped, drawBar, drawMessage, drawModelOutline, drawPicture, fitText, heating, lineHeight, MIN_PX, percent, phaseColor, type Box, type Ctx } from './draw.ts';
import { L } from './i18n.ts';
import { DONE_AT, fill, FREE, HEATING, IS_OFF, LAYER, LAYERS, LEFT, PHASE, SET_UP, TAKE_OFF, TOOK } from './labels.ts';
import { drawTemps } from './temps.ts';
import { loadSnapshot, loadThumb } from './pictures.ts';
import { STATUS } from './source.ts';
import { ACTIVE, ENDED, type Phase, type PrinterData } from './types.ts';

export interface JobPicture {
  img: Image | Canvas;
  kind: 'model' | 'camera';
}
export interface JobData {
  picture?: JobPicture;
}

export const jobOptions = t.object({
  picture: t.enum(['model', 'camera', 'none'] as const, {
    default: 'model',
    label: L('Picture', 'Imagen', 'Bild', '图片', '圖片'),
    labels: {
      model: L('The model (the slicer\'s thumbnail, else the camera)', 'El modelo (la miniatura del laminador o, si no, la cámara)', 'Das Modell (Vorschaubild des Slicers, sonst die Kamera)', '模型（切片软件的缩略图，没有则用摄像头）', '模型（切片軟體的縮圖，沒有則用攝影機）'),
      camera: L('The camera', 'La cámara', 'Die Kamera', '摄像头', '攝影機'),
      none: L('None', 'Ninguna', 'Keines', '不显示', '不顯示'),
    },
    help: L(
      'The slicer\'s thumbnail needs a slicer that writes them into the G-code (PrusaSlicer, OrcaSlicer, Cura, SuperSlicer), and on OctoPrint a plugin that reads them.',
      'La miniatura necesita un laminador que la escriba en el G-code (PrusaSlicer, OrcaSlicer, Cura, SuperSlicer) y, en OctoPrint, un plugin que la lea.',
      'Das Vorschaubild braucht einen Slicer, der es in den G-Code schreibt (PrusaSlicer, OrcaSlicer, Cura, SuperSlicer), und bei OctoPrint ein Plugin, das es liest.',
      '缩略图需要切片软件把它写进 G-code（PrusaSlicer、OrcaSlicer、Cura、SuperSlicer），OctoPrint 还需要一个读取它的插件。',
      '縮圖需要切片軟體把它寫進 G-code（PrusaSlicer、OrcaSlicer、Cura、SuperSlicer），OctoPrint 還需要一個讀取它的外掛。',
    ),
  }),
  showTemps: t.boolean({
    default: true,
    label: L('Show the temperatures', 'Mostrar las temperaturas', 'Temperaturen anzeigen', '显示温度', '顯示溫度'),
  }),
});
type JobOptions = typeof jobOptions.default;

const isActive = (p: Phase) => ACTIVE.includes(p);
const isEnded = (p: Phase) => ENDED.includes(p);

/** The picture to paint: what `fetch` decoded, or the sample's own drawings. */
function pictureOf(ctx: Ctx, d: PrinterData, size: number): JobPicture | undefined {
  const o = ctx.options as JobOptions;
  if (o.picture === 'none') return undefined;
  if (d.demo) return o.picture === 'camera' ? { img: demoCamera(ctx.canvas, size * 1.33, size, d.job?.progress ?? 0.6), kind: 'camera' } : { img: demoModel(ctx.canvas, size), kind: 'model' };
  return (ctx.data as JobData | undefined)?.picture;
}

interface Row {
  h: number;
  draw: (y: number) => void;
}

/** The words of a print, shared by both layouts. */
function wordsOf(ctx: Ctx, d: PrinterData) {
  const { fmt } = ctx;
  const o = ctx.options as JobOptions;
  const job = d.job;
  const phase = d.phase;
  const left = job?.leftMs;
  const done = phase === 'finished';
  const ago = job?.endedAt !== undefined ? fmt.ago(job.endedAt) : undefined;
  const phaseWord = phase === 'preparing' && (heating(d.nozzle) || heating(d.bed)) ? ctx.t(HEATING) : ctx.t(PHASE[phase]);
  const detail = isEnded(phase) && ago ? ago : job?.layers && job.layer !== undefined && (phase === 'printing' || phase === 'paused') ? fill(ctx.t, LAYER, { n: job.layer, total: job.layers }) : job?.layers && phase === 'preparing' ? fill(ctx.t, LAYERS, { total: job.layers }) : '';
  return {
    name: job?.name ?? d.name,
    done,
    progress: done ? 1 : (job?.progress ?? 0),
    phaseWord,
    status: [phaseWord, detail].filter(Boolean).join(' · '),
    // Under the bar: what to do, or the printer's words, or the temperatures.
    // An error with nothing printing has its words big already (in paint): not twice.
    foot: done ? ctx.t(TAKE_OFF) : (phase === 'failed' || phase === 'paused' || (phase === 'error' && job)) && d.message ? d.message : '',
    // Else the temperatures, written as short as the width asks (temps.ts).
    temps: !done && !((phase === 'failed' || phase === 'paused' || phase === 'error') && d.message) && o.showTemps && !!(d.nozzle || d.bed),
    times: done ? (job?.elapsedMs ? [fill(ctx.t, TOOK, { d: fmt.duration(job.elapsedMs) })] : []) : isActive(phase) && left !== undefined ? [fill(ctx.t, LEFT, { d: fmt.duration(left, { round: 'up' }) }), fill(ctx.t, DONE_AT, { t: fmt.time(ctx.now + left) })] : [],
    pct: job ? percent(ctx.locale, done ? 1 : (job.progress ?? 0), done) : '',
  };
}

/** The bar's colour: the accent printing, amber paused, green done, faint when it stopped. */
function barColor(ctx: Ctx, d: PrinterData): string {
  const c = ctx.theme.colors;
  return d.phase === 'finished' ? c.ok : d.phase === 'paused' ? c.warn : isEnded(d.phase) ? c.inkFaint : c.accent;
}

/** The model's picture (or the camera's) in `pic`. */
function drawPic(g: Graphics, ctx: Ctx, d: PrinterData, pic: Box): void {
  const p = pictureOf(ctx, d, Math.max(pic.w, pic.h));
  const r = Math.round(Math.min(pic.w, pic.h) * 0.06);
  // A model on a panel of its own; a camera view filling it.
  g.fillStyle = ctx.theme.colors.surface;
  g.beginPath();
  g.roundRect(pic.x, pic.y, pic.w, pic.h, r);
  g.fill();
  if (p?.kind === 'camera') drawPicture(g, p.img, pic, 'cover', r);
  else if (p) drawPicture(g, p.img, { x: pic.x + pic.w * 0.06, y: pic.y + pic.h * 0.06, w: pic.w * 0.88, h: pic.h * 0.88 }, 'contain');
  else drawModelOutline(g, ctx, pic);
}

/**
 * A low strip (a row of a bar panel): the picture, the name and what it is
 * doing, the percentage big, the times, and the bar along the bottom.
 */
function paintStrip(g: Graphics, ctx: Ctx, d: PrinterData): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const o = ctx.options as JobOptions;
  const w = wordsOf(ctx, d);
  let x = box.x;
  if (o.picture !== 'none' && box.h >= 56) {
    const side = o.picture === 'camera' ? Math.round(box.h * 1.33) : box.h;
    drawPic(g, ctx, d, { x, y: box.y, w: side, h: box.h });
    x += side + Math.max(8, Math.round(box.h * 0.12));
  }
  const area = { x, y: box.y, w: box.x + box.w - x, h: box.h };
  const bh = Math.max(4, Math.round(box.h * 0.07));
  const top = { ...area, h: area.h - bh - Math.max(4, Math.round(box.h * 0.1)) };
  const s = clamp(Math.round(Math.min(top.h * 0.3, area.w / 26)), MIN_PX, 28);
  const lh = lineHeight(ctx, s);
  const tf = { size: s, family: theme.fonts.sans, color: c.inkDim };
  const tw = Math.max(0, ...w.times.map((l) => kit.measureTracked(g, l, tf)));
  const gap = Math.round(s * 0.9);
  // The percentage as big as the strip's top allows, beside the times.
  const pf = { size: Math.round(Math.min(top.h * 0.82, s * 3)), family: theme.fonts.monoBold, color: isActive(d.phase) || w.done ? c.ink : c.inkDim };
  const pw = w.pct ? kit.measureTracked(g, w.pct, pf) : 0;
  const showTimes = tw > 0 && area.w - tw - pw - gap * 2 >= area.w * 0.3;
  const right = area.x + area.w - (showTimes ? tw + gap : 0);
  const textW = right - area.x - pw - gap;
  if (w.pct) kit.drawTracked(g, w.pct, right - pw, top.y + Math.round(top.h / 2 + pf.size * 0.36), pf);
  if (showTimes) {
    let ty = top.y + Math.round((top.h - w.times.length * lh) / 2) + s;
    for (const [i, l] of w.times.entries()) {
      kit.drawTracked(g, l, area.x + area.w - kit.measureTracked(g, l, tf), ty, { ...tf, color: i === 0 ? c.ink : c.inkDim });
      ty += lh;
    }
  }
  const nf = { size: Math.round(s * 1.1), family: theme.fonts.sansBold, color: c.ink };
  const two = top.h >= lineHeight(ctx, nf.size) + lh;
  const status = d.message && (d.phase === 'failed' || d.phase === 'paused' || d.phase === 'error') ? `${w.phaseWord} · ${d.message}` : w.status;
  const block = (two ? lineHeight(ctx, nf.size) : 0) + lh;
  let y = top.y + Math.round((top.h - block) / 2);
  if (two) {
    kit.drawTracked(g, kit.truncate(g, w.name, textW, nf), area.x, y + nf.size, nf);
    y += lineHeight(ctx, nf.size);
  }
  const sf = { size: s, family: theme.fonts.sans, color: phaseColor(ctx, d.phase) };
  kit.drawTracked(g, kit.truncate(g, two ? status : `${w.name} · ${status}`, textW, sf), area.x, y + s, sf);
  if (d.job) drawBar(g, ctx, { x: area.x, y: area.y + area.h - bh, w: area.w, h: bh }, w.progress, barColor(ctx, d), shine(ctx));
}

function paint(g: Graphics, ctx: Ctx, d: PrinterData): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const o = ctx.options as JobOptions;
  const job = d.job;
  const phase = d.phase;
  const color = phaseColor(ctx, phase);
  // A low, long tile: everything in a row.
  if (box.h < 150 && box.w >= box.h * 3.2) return paintStrip(g, ctx, d);

  // Where the picture goes: beside on a wide tile, above on a square or tall one, nowhere on a small one.
  const wide = box.w >= box.h * 1.55;
  let pic: Box | undefined;
  let info: Box = box;
  if (o.picture !== 'none') {
    if (wide && box.h >= 72) {
      const side = Math.round(Math.min(box.h, box.w * 0.36));
      const pw = o.picture === 'camera' ? Math.round(Math.min(side * 1.33, box.w * 0.42)) : side;
      const gap = Math.max(8, Math.round(side * 0.07));
      pic = { x: box.x, y: box.y + Math.round((box.h - side) / 2), w: pw, h: side };
      info = { x: box.x + pw + gap, y: box.y, w: box.w - pw - gap, h: box.h };
    } else if (!wide && box.h >= 300 && box.w >= 150) {
      const ph = Math.round(Math.min(box.h * 0.46, box.w * (o.picture === 'camera' ? 0.75 : 0.8)));
      const gap = Math.max(6, Math.round(ph * 0.05));
      pic = { x: box.x, y: box.y, w: box.w, h: ph };
      info = { x: box.x, y: box.y + ph + gap, w: box.w, h: box.h - ph - gap };
    }
  }
  if (pic) drawPic(g, ctx, d, pic);

  // The words, from the most to the least needed; the size is the largest at which they fit.
  const { name, done, progress, status: statusText, foot: footText, temps, times: timeLines, pct } = wordsOf(ctx, d);

  const plan = (s: number, keep: { kicker: boolean; status: boolean; foot: boolean }): Row[] => {
    const rows: Row[] = [];
    const big = Math.round(s * 2.3);
    if (keep.kicker && job) {
      const f = { size: Math.max(MIN_PX, Math.round(s * 0.72)), family: theme.fonts.sansBold, color: c.inkDim };
      rows.push({ h: lineHeight(ctx, f.size), draw: (y) => kit.drawTracked(g, kit.truncate(g, d.name.toUpperCase(), info.w, f), info.x, y + f.size, f) });
    }
    const tf = { size: Math.round(s * 1.12), family: theme.fonts.sansBold, color: c.ink };
    rows.push({ h: lineHeight(ctx, tf.size), draw: (y) => kit.drawTracked(g, kit.truncate(g, name, info.w, tf), info.x, y + tf.size, tf) });
    if (keep.status) {
      const sf = { size: Math.round(s), family: theme.fonts.sans, color };
      rows.push({ h: lineHeight(ctx, sf.size), draw: (y) => kit.drawTracked(g, kit.truncate(g, statusText, info.w, sf), info.x, y + sf.size, sf) });
    }
    if (job) {
      const tl = { size: Math.max(MIN_PX, Math.round(s * 0.9)), family: theme.fonts.sans, color: c.inkDim };
      const pf = { size: big, family: theme.fonts.monoBold, color: isActive(phase) || done ? c.ink : c.inkDim };
      const tw = Math.max(0, ...timeLines.map((l) => kit.measureTracked(g, l, tl)));
      // The times beside the percentage when both fit at a fair size; else on a line of their own under the bar.
      const beside = timeLines.length > 0 && info.w - tw - s * 0.8 >= Math.min(kit.measureTracked(g, pct, pf), info.w * 0.3);
      const size = fitText(ctx, g, pct, beside ? info.w - tw - Math.round(s * 0.8) : info.w, pf, MIN_PX);
      const bigH = Math.max(size, beside ? timeLines.length * lineHeight(ctx, tl.size) : 0);
      rows.push({
        h: Math.round(bigH * 1.08),
        draw: (y) => {
          const base = y + Math.round(bigH * 0.5 + size * 0.36);
          kit.drawTracked(g, pct, info.x, base, { ...pf, size });
          if (!beside) return;
          const lh = lineHeight(ctx, tl.size);
          let ty = y + Math.round((bigH - timeLines.length * lh) / 2) + tl.size;
          for (const [i, l] of timeLines.entries()) {
            const w = kit.measureTracked(g, l, tl);
            kit.drawTracked(g, l, info.x + info.w - w, ty, { ...tl, color: i === 0 ? c.ink : c.inkDim });
            ty += lh;
          }
        },
      });
      const bh = Math.max(4, Math.round(s * 0.5));
      rows.push({ h: bh + Math.round(s * 0.55), draw: (y) => drawBar(g, ctx, { x: info.x, y: y + Math.round(s * 0.15), w: info.w, h: bh }, progress, barColor(ctx, d), shine(ctx)) });
      if (!beside && timeLines.length) {
        const line = timeLines.join(' · ');
        rows.push({ h: lineHeight(ctx, tl.size), draw: (y) => kit.drawTracked(g, kit.truncate(g, line, info.w, tl), info.x, y + tl.size, { ...tl, color: c.ink }) });
      }
    } else if (phase === 'error') {
      // The printer in trouble, nothing printing: its words, big.
      const mf = Math.round(s * 1.05);
      rows.push({ h: lineHeight(ctx, mf) * 2, draw: (y) => drawMessage(g, ctx, d.message ?? ctx.t(PHASE.error), { box: { x: info.x, y, w: info.w, h: lineHeight(ctx, mf) * 2 }, color: c.alert }) });
    }
    if (keep.foot && footText) {
      const ff = { size: Math.max(MIN_PX, Math.round(s * 0.88)), family: theme.fonts.sans, color: done ? c.ok : phase === 'failed' || phase === 'error' ? c.alert : c.inkDim };
      // The printer's words are why it stopped: on two lines rather than cut short.
      const lines = done ? [kit.truncate(g, footText, info.w, ff)] : kit.wrapLines(g, footText, info.w, 2, ff);
      const lh = lineHeight(ctx, ff.size);
      rows.push({ h: lh * lines.length, draw: (y) => lines.forEach((l, i) => kit.drawTracked(g, l, info.x, y + i * lh + ff.size, ff)) });
    } else if (keep.foot && temps) {
      const ff = { size: Math.max(MIN_PX, Math.round(s * 0.88)), family: theme.fonts.sans, color: c.inkDim };
      rows.push({ h: lineHeight(ctx, ff.size), draw: (y) => void drawTemps(g, ctx, d.nozzle, d.bed, info.x, y + ff.size, info.w, ff) });
    }
    return rows;
  };

  // As big as fits, up to a size that reads well; rows dropped (least needed first) when even the smallest doesn't.
  const total = (rows: Row[]) => rows.reduce((a, r) => a + r.h, 0);
  const tries = [
    { kicker: true, status: true, foot: true },
    { kicker: false, status: true, foot: true },
    { kicker: false, status: true, foot: false },
    { kicker: false, status: false, foot: false },
  ];
  const cap = clamp(Math.round(Math.min(info.w / 10, info.h / 7, 40)), MIN_PX, 40);
  let rows: Row[] = [];
  for (const keep of tries) {
    let s = cap;
    rows = plan(s, keep);
    while (total(rows) > info.h && s > MIN_PX) rows = plan(--s, keep);
    if (total(rows) <= info.h) break;
  }
  let y = info.y + Math.max(0, Math.round((info.h - total(rows)) / 2));
  clipped(g, info, () => {
    for (const r of rows) {
      r.draw(y);
      y += r.h;
    }
  });
}

/** How far the finishing animation's light has swept, 0 when none plays. */
function shine(ctx: Ctx): number {
  const a = ctx.anim;
  // Nothing at the first and last frames: they are the still picture.
  return a?.plan.id === 'done' && a.t > 0 && a.t < 1 ? a.t : 0;
}

function render(g: Graphics, ctx: Ctx): void {
  const d = ctx.sources[STATUS] as PrinterData | undefined;
  if (!d) return;
  if (!d.configured) return drawMessage(g, ctx, ctx.t(SET_UP));
  if (d.phase === 'idle' || d.phase === 'offline') return drawEmpty(g, ctx, d.phase === 'offline' ? fill(ctx.t, IS_OFF, { name: d.name }) : ctx.t(FREE));
  clipped(g, ctx.box, () => paint(g, ctx, d));
}

export const job = defineWidget<typeof jobOptions, JobData>({
  id: 'job',
  name: L('Print', 'Impresión', 'Druck', '打印任务', '列印工作'),
  description: L(
    'The print going on: the model, how far it is, how long is left and when it will be done, the layer and the temperatures. Finished, failed or paused, it takes its tile over until you see to it; free, it gives its turn to the tile\'s other widgets.',
    'La impresión en curso: el modelo, por dónde va, cuánto queda y a qué hora termina, la capa y las temperaturas. Terminada, fallida o en pausa, se queda con su hueco hasta que la atiendas; libre, cede el turno a los demás widgets de la tesela.',
    'Der laufende Druck: das Modell, wie weit er ist, wie lange es noch dauert und wann er fertig ist, die Schicht und die Temperaturen. Fertig, fehlgeschlagen oder pausiert, übernimmt er seine Kachel, bis du dich darum kümmerst; frei, lässt er den anderen Widgets der Kachel den Vortritt.',
    '正在进行的打印：模型、进度、剩余时间和完成时刻、当前层和温度。打印完成、失败或暂停时，会一直占用格子直到你处理；打印机空闲时，把格子让给其他小组件。',
    '正在進行的列印：模型、進度、剩餘時間與完成時刻、目前層數和溫度。列印完成、失敗或暫停時，會一直佔用方格直到你處理；印表機閒置時，把方格讓給其他小工具。',
  ),
  icon: 'printer',
  category: 'system',
  tags: ['3d printer', 'klipper', 'moonraker', 'octoprint', 'bambu lab', 'maker'],
  size: { min: { w: 160, h: 70 }, preferred: { w: 600, h: 300 } },
  sources: [STATUS],
  options: jobOptions,
  intervalMs: 15_000,
  timeoutMs: 20_000,
  async fetch(ctx): Promise<JobData> {
    const d = ctx.sources[STATUS] as PrinterData | undefined;
    const o = ctx.options;
    if (!d?.configured || d.demo || o.picture === 'none' || !d.job) return {};
    if (o.picture === 'model' && d.thumb) {
      const img = await loadThumb(ctx.canvas, d.thumb).catch(() => undefined);
      if (img) return { picture: { img, kind: 'model' } };
    }
    if (d.camera && (isActive(d.phase) || isEnded(d.phase))) {
      const img = await loadSnapshot(ctx.canvas, d.camera, { signal: ctx.signal, size: { width: 640, height: 480 } }).catch(() => undefined);
      if (img) return { picture: { img, kind: 'camera' } };
    }
    return {};
  },
  redraw: ({ sources }) => {
    const d = sources[STATUS] as PrinterData | undefined;
    return d && (isActive(d.phase) || isEnded(d.phase)) ? 'minute' : 'never';
  },
  urgent: ({ sources }) => {
    const p = (sources[STATUS] as PrinterData | undefined)?.phase;
    return p === 'paused' || p === 'finished' || p === 'failed' || p === 'error';
  },
  empty: ({ sources }) => {
    const d = sources[STATUS] as PrinterData | undefined;
    return !!d?.configured && (d.phase === 'idle' || d.phase === 'offline');
  },
  idle: ({ sources }) => {
    const p = (sources[STATUS] as PrinterData | undefined)?.phase;
    return p === 'idle' || p === 'offline';
  },
  // When a print finishes, a light sweeps along its full bar.
  animationCooldownMs: 60_000,
  animation: ({ trigger, sources, prev }) => {
    if (trigger !== 'data') return null;
    const was = (prev?.sources[STATUS] as PrinterData | undefined)?.phase;
    const now = (sources[STATUS] as PrinterData | undefined)?.phase;
    return now === 'finished' && was && isActive(was) ? { id: 'done', frames: 26, fps: 13 } : null;
  },
  render: (g, ctx) => render(g, ctx as Ctx),
  demo: ({ now, locale }) => ({ sources: { [STATUS]: demoStatus(now, locale) } }),
});
