/** Drawing shared by the widgets: fitted text, messages, the progress bar and pictures, all sized from the box. */
import type { Graphics, Image, Canvas, RenderContext } from '@kiosko/sdk';
import type { Phase, Temp } from './types.ts';

export type Ctx = RenderContext<any, any>;
export type Box = { x: number; y: number; w: number; h: number };

/** The smallest text drawn, in px of the box: readable on a panel across the desk. */
export const MIN_PX = 11;

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Chinese lines need the height of the panel's legible minimum, which Kiosko paints small CJK text at. */
export const lineHeight = (ctx: Pick<Ctx, 'locale'>, size: number) => Math.round(/^zh/i.test(ctx.locale) ? Math.max(size * 1.45, 21) : size * 1.38);

/** Paints inside the box only, whatever happens. */
export function clipped(g: Graphics, box: Box, paint: () => void): void {
  g.save();
  g.beginPath();
  g.rect(box.x, box.y, box.w, box.h);
  g.clip();
  try {
    paint();
  } finally {
    g.restore();
  }
}

/** The largest size, up to `font.size`, at which `text` fits in `maxW`. */
export function fitText(ctx: Pick<Ctx, 'kit'>, g: Graphics, text: string, maxW: number, font: { size: number; family: string }, min = MIN_PX): number {
  const w = ctx.kit.measureTracked(g, text, { ...font, size: 100 });
  let size = w > 0 ? Math.min(font.size, Math.floor((100 * maxW) / w)) : font.size;
  while (size > min && ctx.kit.measureTracked(g, text, { ...font, size }) > maxW) size--;
  return Math.max(min, size);
}

/** The colour of a phase: the accent while printing, amber paused, green finished, red when something went wrong. */
export function phaseColor(ctx: Pick<Ctx, 'theme'>, phase: Phase): string {
  const c = ctx.theme.colors;
  switch (phase) {
    case 'printing':
    case 'preparing':
      return c.accent;
    case 'paused':
      return c.warn;
    case 'finished':
      return c.ok;
    case 'failed':
    case 'error':
      return c.alert;
    default:
      return c.inkDim;
  }
}

/** `62 %` / `62%` as the user's language writes it; never 100 % before it's done. */
export function percent(locale: string, p: number, done = false): string {
  const v = done ? 1 : Math.min(0.99, Math.floor(p * 100) / 100);
  try {
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(v);
  } catch {
    return `${Math.round(v * 100)}%`;
  }
}

/** `215/215 °C`, or `24 °C` with the heater off. */
export const tempText = (t: Temp) => (t.target > 0 ? `${Math.round(t.now)}/${Math.round(t.target)} °C` : `${Math.round(t.now)} °C`);

/** A heater still on its way to its target. */
export const heating = (t: Temp | undefined) => !!t && t.target > 0 && t.now < t.target - 3;

/**
 * A progress bar: a track and the part done, rounded. `shine` (0..1, the
 * finishing animation) sweeps a light along it.
 */
export function drawBar(g: Graphics, ctx: Ctx, box: Box, p: number, color: string, shine = 0): void {
  const { kit, theme } = ctx;
  const r = box.h / 2;
  const round = (x: number, w: number) => {
    g.beginPath();
    g.roundRect(x, box.y, Math.max(w, Math.min(box.h, box.w)), box.h, r);
  };
  round(box.x, box.w);
  g.fillStyle = theme.colors.surfaceEdge;
  g.fill();
  const w = Math.round(box.w * clamp(p, 0, 1));
  if (w > 0) {
    round(box.x, w);
    g.fillStyle = color;
    g.fill();
  }
  if (shine > 0 && w > 0) {
    const cx = box.x + box.w * shine;
    const grad = g.createLinearGradient(cx - box.w * 0.18, 0, cx + box.w * 0.18, 0);
    grad.addColorStop(0, kit.css(kit.hex('#ffffff'), 0));
    grad.addColorStop(0.5, kit.css(kit.hex('#ffffff'), 0.55 * Math.sin(Math.PI * shine)));
    grad.addColorStop(1, kit.css(kit.hex('#ffffff'), 0));
    g.save();
    round(box.x, w);
    g.clip();
    g.fillStyle = grad;
    g.fillRect(box.x, box.y, w, box.h);
    g.restore();
  }
}

/** A picture filling `box`, cropped to its shape (`cover`) or whole with bands (`contain`), on a rounded corner of `radius`. */
export function drawPicture(g: Graphics, img: Image | Canvas, box: Box, fit: 'cover' | 'contain', radius = 0, bg?: string): void {
  const iw = img.width;
  const ih = img.height;
  if (!iw || !ih || box.w <= 0 || box.h <= 0) return;
  g.save();
  g.beginPath();
  if (radius > 0) g.roundRect(box.x, box.y, box.w, box.h, radius);
  else g.rect(box.x, box.y, box.w, box.h);
  g.clip();
  if (bg) {
    g.fillStyle = bg;
    g.fillRect(box.x, box.y, box.w, box.h);
  }
  const s = fit === 'cover' ? Math.max(box.w / iw, box.h / ih) : Math.min(box.w / iw, box.h / ih);
  const w = iw * s;
  const h = ih * s;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
  g.restore();
}

/** A message in the box, as big as reads well, wrapped, in `color` (dim by default). */
export function drawMessage(g: Graphics, ctx: Ctx, text: string, o: { color?: string; box?: Box } = {}): void {
  const box = o.box ?? ctx.box;
  const { kit, theme } = ctx;
  let size = clamp(Math.round(Math.min(box.h * 0.2, box.w / 12)), MIN_PX, 26);
  let lines: string[] = [];
  for (;; size--) {
    const n = Math.max(1, Math.min(4, Math.floor(box.h / lineHeight(ctx, size))));
    lines = kit.wrapLines(g, text, box.w, n, { size, family: theme.fonts.sans });
    if (size <= MIN_PX || !lines.at(-1)?.endsWith('…')) break;
  }
  const lh = lineHeight(ctx, size);
  const font = { size, family: theme.fonts.sans, color: o.color ?? theme.colors.inkDim };
  let y = box.y + Math.max(0, (box.h - lines.length * lh) / 2) + size * 0.95;
  for (const l of lines) {
    kit.drawTracked(g, l, box.x, y, font);
    y += lh;
  }
}

/**
 * The picture of a model when the printer gives none: a box in outline,
 * drawn as slicers draw a model, in faint ink.
 */
export function drawModelOutline(g: Graphics, ctx: Ctx, box: Box): void {
  const c = ctx.theme.colors;
  const s = Math.min(box.w, box.h) * 0.32;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2 + s * 0.1;
  const dx = s * 0.87;
  const dy = s * 0.5;
  const top = [
    [cx, cy - s - dy],
    [cx + dx, cy - s],
    [cx, cy - s + dy],
    [cx - dx, cy - s],
  ] as const;
  g.save();
  g.lineJoin = 'round';
  g.lineWidth = Math.max(1.5, s * 0.06);
  g.strokeStyle = c.inkFaint;
  g.beginPath();
  g.moveTo(top[0][0], top[0][1]);
  for (const [x, y] of top.slice(1)) g.lineTo(x, y);
  g.closePath();
  g.moveTo(cx - dx, cy - s);
  g.lineTo(cx - dx, cy);
  g.lineTo(cx, cy + dy);
  g.lineTo(cx + dx, cy);
  g.lineTo(cx + dx, cy - s);
  g.moveTo(cx, cy - s + dy);
  g.lineTo(cx, cy + dy);
  g.stroke();
  g.restore();
}
