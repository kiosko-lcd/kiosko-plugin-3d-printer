/** The words the widgets paint, in the plugin's five languages. Short: they go on a small panel. */
import type { Localized } from '@kiosko/sdk';
import { L } from './i18n.ts';
import type { Phase } from './types.ts';

export const PHASE: Record<Phase, Localized> = {
  idle: L('Free', 'Libre', 'Frei', '空闲', '閒置'),
  offline: L('Off', 'Apagada', 'Aus', '已关机', '已關機'),
  preparing: L('Preparing', 'Preparando', 'Bereitet vor', '准备中', '準備中'),
  printing: L('Printing', 'Imprimiendo', 'Druckt', '打印中', '列印中'),
  paused: L('Paused', 'En pausa', 'Pausiert', '已暂停', '已暫停'),
  finished: L('Finished', 'Terminada', 'Fertig', '已完成', '已完成'),
  cancelled: L('Cancelled', 'Cancelada', 'Abgebrochen', '已取消', '已取消'),
  failed: L('Failed', 'Ha fallado', 'Fehlgeschlagen', '打印失败', '列印失敗'),
  error: L('Error', 'Error', 'Fehler', '错误', '錯誤'),
};

export const HEATING = L('Heating', 'Calentando', 'Heizt auf', '加热中', '加熱中');
export const NOZZLE = L('Nozzle', 'Boquilla', 'Düse', '喷嘴', '噴嘴');
export const BED = L('Bed', 'Cama', 'Bett', '热床', '熱床');
/** `{d}`: a duration ("1 h 12"). */
export const LEFT = L('{d} left', 'Quedan {d}', 'Noch {d}', '剩余 {d}', '剩餘 {d}');
/** `{t}`: a time of day ("17:42"). */
export const DONE_AT = L('Done at {t}', 'Termina a las {t}', 'Fertig um {t}', '{t} 完成', '{t} 完成');
/** `{d}`: how long the print took. */
export const TOOK = L('Took {d}', 'Ha tardado {d}', 'Dauer {d}', '用时 {d}', '用時 {d}');
/** `{n}` of `{total}`. */
export const LAYER = L('Layer {n}/{total}', 'Capa {n}/{total}', 'Schicht {n}/{total}', '第 {n}/{total} 层', '第 {n}/{total} 層');
export const LAYERS = L('{total} layers', '{total} capas', '{total} Schichten', '共 {total} 层', '共 {total} 層');
export const TAKE_OFF = L('Take the part off the bed', 'Retira la pieza de la cama', 'Teil vom Bett nehmen', '请取下模型', '請取下模型');
export const FREE = L('The printer is free', 'La impresora está libre', 'Der Drucker ist frei', '打印机空闲', '印表機閒置');
/** `{name}`: the printer's. */
export const IS_OFF = L('{name} is off', '{name} está apagada', '{name} ist aus', '{name} 已关机', '{name} 已關機');
export const SET_UP = L(
  'Set the printer up in Settings → Data sources → 3D printer',
  'Configura la impresora en Ajustes → Fuentes de datos → Impresora 3D',
  'Richte den Drucker unter Einstellungen → Datenquellen → 3D-Drucker ein',
  '请在“设置 → 数据源 → 3D 打印机”中设置打印机',
  '請在「設定 → 資料來源 → 3D 印表機」中設定印表機',
);
export const NO_CAMERA = L('No camera', 'Sin cámara', 'Keine Kamera', '没有摄像头', '沒有攝影機');
export const NO_PICTURE = L('No picture from the camera', 'La cámara no da imagen', 'Kein Bild von der Kamera', '摄像头没有画面', '攝影機沒有畫面');

/** `{key}` replaced in a localized text, picked in the user's language. */
export function fill(t: (x: Localized) => string, text: Localized, vars: Record<string, string | number>): string {
  return t(text).replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all));
}
