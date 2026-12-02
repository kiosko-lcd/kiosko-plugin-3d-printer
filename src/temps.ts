/**
 * The temperatures line, never cut: of the ways to write it, from the
 * fullest to the shortest, the first that fits the width is drawn.
 *
 *   Nozzle 240/240 °C   Bed 80/80 °C     the targets
 *   Nozzle 240 °C · Bed 60/80 °C         a target only while it isn't reached
 *   Nozzle 240 °C · Bed 80 °C            no targets
 *   [nozzle] 240 °C  [bed] 60/80 °C      icons instead of words (drawn here, any language)
 *   [nozzle] 240 °C  [bed] 80 °C
 *   [nozzle] 240 °C                      the nozzle alone
 *
 * Nothing is drawn when not even the last one fits: a figure is never cut.
 */
import type { Graphics } from '@kiosko/sdk';
import type { Ctx } from './draw.ts';
import { BED, NOZZLE } from './labels.ts';
import type { Temp } from './types.ts';

type Icon = 'nozzle' | 'bed';
interface Part {
  icon?: Icon;
  text: string;
}
interface Variant {
  parts: Part[];
  sep: string;
}

/** A heater at its target (within 2 °C), or off. */
const settled = (t: Temp) => t.target <= 0 || Math.abs(t.now - t.target) <= 2;
const deg = (t: Temp) => `${Math.round(t.now)} °C`;
const withTarget = (t: Temp) => (t.target > 0 ? `${Math.round(t.now)}/${Math.round(t.target)} °C` : deg(t));
const short = (t: Temp) => (settled(t) ? deg(t) : withTarget(t));

/** The ways to write the line, fullest first. */
export function variants(ctx: Pick<Ctx, 't'>, nozzle: Temp | undefined, bed: Temp | undefined): Variant[] {
  const heaters = [nozzle && { icon: 'nozzle' as const, label: ctx.t(NOZZLE), t: nozzle }, bed && { icon: 'bed' as const, label: ctx.t(BED), t: bed }].filter((h): h is NonNullable<typeof h> => !!h);
  if (!heaters.length) return [];
  const words = (f: (t: Temp) => string, sep: string): Variant => ({ parts: heaters.map((h) => ({ text: `${h.label} ${f(h.t)}` })), sep });
  const icons = (f: (t: Temp) => string, only?: Icon): Variant => ({ parts: heaters.filter((h) => !only || h.icon === only).map((h) => ({ icon: h.icon, text: f(h.t) })), sep: '  ' });
  return [words(withTarget, '   '), words(short, ' · '), words(deg, ' · '), icons(short), icons(deg), icons(deg, heaters[0]!.icon)];
}

/** How wide a variant is drawn at `size`. */
function widthOf(g: Graphics, ctx: Pick<Ctx, 'kit'>, v: Variant, font: { size: number; family: string }): number {
  const sepW = ctx.kit.measureTracked(g, v.sep, font);
  return v.parts.reduce((w, p, i) => w + (i ? sepW : 0) + (p.icon ? iconW(font.size) : 0) + ctx.kit.measureTracked(g, p.text, font), 0);
}

const iconW = (size: number) => Math.round(size * 1.15);

/** A heater as a few lines: the hotend (a block over a nozzle), the bed (a plate under heat waves). */
function drawIcon(g: Graphics, icon: Icon, x: number, baseline: number, size: number, color: string): void {
  const s = size;
  const top = baseline - s * 0.78;
  g.save();
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = Math.max(1, s * 0.09);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  if (icon === 'nozzle') {
    const cx = x + s * 0.45;
    g.strokeRect(cx - s * 0.32, top, s * 0.64, s * 0.42);
    g.beginPath();
    g.moveTo(cx - s * 0.2, top + s * 0.42);
    g.lineTo(cx + s * 0.2, top + s * 0.42);
    g.lineTo(cx, baseline);
    g.closePath();
    g.fill();
  } else {
    g.fillRect(x + s * 0.05, baseline - s * 0.14, s * 0.8, s * 0.14);
    for (const k of [0.18, 0.45, 0.72]) {
      const wx = x + s * k;
      g.beginPath();
      g.moveTo(wx, baseline - s * 0.28);
      g.quadraticCurveTo(wx + s * 0.12, baseline - s * 0.45, wx, baseline - s * 0.6);
      g.quadraticCurveTo(wx - s * 0.12, baseline - s * 0.72, wx, baseline - s * 0.85);
      g.stroke();
    }
  }
  g.restore();
}

/**
 * Draws the first variant that fits `w` at `font`, from `x` on the
 * baseline `y`. False (and nothing drawn) when none does.
 */
export function drawTemps(g: Graphics, ctx: Pick<Ctx, 'kit' | 't'>, nozzle: Temp | undefined, bed: Temp | undefined, x: number, y: number, w: number, font: { size: number; family: string; color: string }): boolean {
  const v = variants(ctx, nozzle, bed).find((c) => widthOf(g, ctx, c, font) <= w);
  if (!v) return false;
  let at = x;
  v.parts.forEach((p, i) => {
    if (i) at += ctx.kit.drawTracked(g, v.sep, at, y, font);
    if (p.icon) {
      drawIcon(g, p.icon, at, y, font.size, font.color);
      at += iconW(font.size);
    }
    at += ctx.kit.drawTracked(g, p.text, at, y, font);
  });
  return true;
}
