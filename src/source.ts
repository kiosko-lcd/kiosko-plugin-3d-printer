/**
 * `3d-printer/status`: a printer on the local network, read every few
 * seconds while some widget shows it (or always, for its alerts, if the
 * user turns that on). One profile per printer: Klipper (Moonraker),
 * OctoPrint or Bambu Lab, each with its address and key.
 *
 * Besides the state it keeps the slicer's thumbnail of the model in the
 * cache folder (once per file) for the widgets to decode, and remembers
 * when a print ended (state.ts).
 */
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineSource, t, type Infer } from '@kiosko/sdk';
import { readBambu } from './backends/bambu.ts';
import { readMoonraker } from './backends/moonraker.ts';
import { readOctoPrint } from './backends/octoprint.ts';
import type { Reading } from './backends/reading.ts';
import { rememberCamera } from './camera-auth.ts';
import { demoStatus } from './demo.ts';
import { connOf, getBytes, hostOf, type Fetch } from './http.ts';
import { L } from './i18n.ts';
import { settle, type Memory } from './state.ts';
import type { Backend, PrinterData, Thumb } from './types.ts';

export const STATUS = '3d-printer/status';

export const statusOptions = t.object({
  kind: t.enum(['moonraker', 'octoprint', 'bambu'] as const, {
    default: 'moonraker',
    label: L('Printer software', 'Software de la impresora', 'Drucker-Software', '打印机软件', '印表機軟體'),
    labels: {
      moonraker: L('Klipper (Moonraker: Mainsail, Fluidd)', 'Klipper (Moonraker: Mainsail, Fluidd)', 'Klipper (Moonraker: Mainsail, Fluidd)', 'Klipper（Moonraker：Mainsail、Fluidd）', 'Klipper（Moonraker：Mainsail、Fluidd）'),
      octoprint: L('OctoPrint', 'OctoPrint', 'OctoPrint', 'OctoPrint', 'OctoPrint'),
      bambu: L('Bambu Lab (LAN mode)', 'Bambu Lab (modo LAN)', 'Bambu Lab (LAN-Modus)', 'Bambu Lab（局域网模式）', 'Bambu Lab（區域網路模式）'),
    },
  }),
  url: t.string({
    risk: 'network',
    placeholder: 'http://voron.local',
    label: L('Address', 'Dirección', 'Adresse', '地址', '位址'),
    help: L(
      'Where the printer answers on your network: the address of its web page (Mainsail, Fluidd, OctoPrint), or Moonraker\'s port (http://voron.local:7125). For Bambu Lab, the printer\'s IP address (on its screen, under Network).',
      'Dónde responde la impresora en tu red: la dirección de su página web (Mainsail, Fluidd, OctoPrint), o el puerto de Moonraker (http://voron.local:7125). En Bambu Lab, la dirección IP de la impresora (en su pantalla, en Red).',
      'Wo der Drucker in deinem Netz antwortet: die Adresse seiner Weboberfläche (Mainsail, Fluidd, OctoPrint) oder der Port von Moonraker (http://voron.local:7125). Bei Bambu Lab die IP-Adresse des Druckers (auf seinem Display unter Netzwerk).',
      '打印机在局域网中的地址：它的网页地址（Mainsail、Fluidd、OctoPrint），或 Moonraker 的端口（http://voron.local:7125）。Bambu Lab 填打印机的 IP 地址（在打印机屏幕的“网络”中）。',
      '印表機在區域網路中的位址：它的網頁位址（Mainsail、Fluidd、OctoPrint），或 Moonraker 的連接埠（http://voron.local:7125）。Bambu Lab 請填印表機的 IP 位址（在印表機螢幕的「網路」中）。',
    ),
  }),
  apiKey: t.string({
    secret: true,
    label: L('API key', 'Clave de la API', 'API-Schlüssel', 'API 密钥', 'API 金鑰'),
    help: L(
      'OctoPrint: make one in Settings → Application Keys (or use your user\'s). Klipper: only if Moonraker asks for one (this machine is not in its trusted clients).',
      'OctoPrint: crea una en Ajustes → Application Keys (o usa la de tu usuario). Klipper: solo si Moonraker la pide (este equipo no está entre sus clientes de confianza).',
      'OctoPrint: unter Einstellungen → Application Keys anlegen (oder den deines Benutzers nehmen). Klipper: nur, wenn Moonraker einen verlangt (dieser Rechner steht nicht in seinen vertrauenswürdigen Clients).',
      'OctoPrint：在“设置 → Application Keys”中创建一个（或使用你用户的密钥）。Klipper：仅当 Moonraker 要求时填写（本机不在它的受信任客户端中）。',
      'OctoPrint：在「設定 → Application Keys」中建立一個（或使用你使用者的金鑰）。Klipper：僅在 Moonraker 要求時填寫（本機不在它的受信任用戶端中）。',
    ),
  }),
  serial: t.string({
    placeholder: '01P00A000000000',
    label: L('Serial number (Bambu Lab)', 'Número de serie (Bambu Lab)', 'Seriennummer (Bambu Lab)', '序列号（Bambu Lab）', '序號（Bambu Lab）'),
    help: L(
      'On the printer\'s screen (Settings → Device) or in Bambu Studio\'s device list. Only for Bambu Lab.',
      'En la pantalla de la impresora (Ajustes → Dispositivo) o en la lista de dispositivos de Bambu Studio. Solo para Bambu Lab.',
      'Auf dem Display des Druckers (Einstellungen → Gerät) oder in der Geräteliste von Bambu Studio. Nur für Bambu Lab.',
      '在打印机屏幕（设置 → 设备）或 Bambu Studio 的设备列表中。仅用于 Bambu Lab。',
      '在印表機螢幕（設定 → 裝置）或 Bambu Studio 的裝置清單中。僅用於 Bambu Lab。',
    ),
  }),
  accessCode: t.string({
    secret: true,
    label: L('Access code (Bambu Lab)', 'Código de acceso (Bambu Lab)', 'Zugangscode (Bambu Lab)', '访问码（Bambu Lab）', '存取碼（Bambu Lab）'),
    help: L(
      'The LAN access code on the printer\'s screen, under Network. The printer must be in LAN mode, and on recent firmware in Developer mode too.',
      'El código de acceso LAN de la pantalla de la impresora, en Red. La impresora tiene que estar en modo LAN y, con firmware reciente, también en modo desarrollador.',
      'Der LAN-Zugangscode auf dem Display des Druckers unter Netzwerk. Der Drucker muss im LAN-Modus sein, bei neuer Firmware auch im Entwicklermodus.',
      '打印机屏幕“网络”中的局域网访问码。打印机需开启局域网模式，较新的固件还需开启开发者模式。',
      '印表機螢幕「網路」中的區域網路存取碼。印表機需開啟區域網路模式，較新的韌體還需開啟開發者模式。',
    ),
  }),
  name: t.string({
    placeholder: 'Voron',
    label: L('Name on the panel', 'Nombre en el panel', 'Name auf dem Panel', '在副屏上的名称', '在面板上的名稱'),
    help: L('Empty: the printer\'s own name, or its address.', 'Vacío: el nombre de la propia impresora, o su dirección.', 'Leer: der eigene Name des Druckers oder seine Adresse.', '留空：使用打印机自己的名称或地址。', '留空：使用印表機自己的名稱或位址。'),
  }),
  camera: t.string({
    advanced: true,
    risk: 'network',
    placeholder: 'http://voron.local/webcam/?action=snapshot',
    label: L('Camera snapshot address', 'Dirección de la foto de la cámara', 'Adresse des Kamerabilds', '摄像头快照地址', '攝影機快照位址'),
    help: L(
      'An address that answers with a JPEG picture. Empty: the printer\'s own webcam, as Moonraker or OctoPrint have it set up.',
      'Una dirección que responda con una foto JPEG. Vacío: la cámara de la propia impresora, como la tengan configurada Moonraker u OctoPrint.',
      'Eine Adresse, die mit einem JPEG-Bild antwortet. Leer: die eigene Webcam des Druckers, wie Moonraker oder OctoPrint sie eingerichtet haben.',
      '一个返回 JPEG 图片的地址。留空：使用 Moonraker 或 OctoPrint 中设置的打印机摄像头。',
      '一個回傳 JPEG 圖片的位址。留空：使用 Moonraker 或 OctoPrint 中設定的印表機攝影機。',
    ),
  }),
  finishedMs: t.duration({
    default: 30 * 60_000,
    min: 0,
    max: 24 * 3_600_000,
    label: L('Show a finished print for', 'Mostrar una impresión terminada durante', 'Fertigen Druck anzeigen für', '完成的打印显示时长', '完成的列印顯示時間'),
    help: L(
      'How long a print that has finished (or was cancelled, or failed) stays on the panel, asking for the part to be taken off. Then the printer counts as free.',
      'Cuánto tiempo sigue en el panel una impresión terminada (o cancelada, o fallida), pidiendo que retires la pieza. Después la impresora cuenta como libre.',
      'Wie lange ein fertiger (abgebrochener oder fehlgeschlagener) Druck auf dem Panel bleibt und darum bittet, das Teil abzunehmen. Danach gilt der Drucker als frei.',
      '打印完成（或取消、失败）后在副屏上保留多久，提醒你取下模型。之后打印机视为空闲。',
      '列印完成（或取消、失敗）後在面板上保留多久，提醒你取下模型。之後印表機視為閒置。',
    ),
  }),
});
export type StatusOptions = Infer<typeof statusOptions>;

/** What the source keeps of each profile between reads. */
interface Kept {
  memory: Memory;
  thumb?: Thumb & { from: string };
}
const kept = new Map<string, Kept>();

/** The printer's address and what it needs, or why there is none. */
function target(o: StatusOptions) {
  const headers: Record<string, string> = o.apiKey.trim() ? { 'X-Api-Key': o.apiKey.trim() } : {};
  if (o.kind === 'bambu') {
    const host = o.url.trim().replace(/^[a-z]+:\/\//i, '').replace(/[/:].*$/, '');
    return host && o.serial.trim() && o.accessCode.trim() ? { host } : undefined;
  }
  const conn = connOf(o.url, headers);
  return conn ? { conn } : undefined;
}

/** Downloads the thumbnail when it is a new one; keeps one file per printer. */
async function keepThumb(k: Kept, r: Reading, o: { conn?: ReturnType<typeof connOf>; cacheDir: string; profile?: string | undefined; signal?: AbortSignal; fetch?: Fetch }): Promise<Thumb | undefined> {
  if (!r.thumb || !o.conn) return undefined;
  if (k.thumb?.from === r.thumb) return { file: k.thumb.file, key: k.thumb.key };
  const { body, type } = await getBytes(o.conn, r.thumb, { maxBytes: 4 * 1024 * 1024, ...(o.signal ? { signal: o.signal } : {}) }, o.fetch);
  if (!/^image\//.test(type) && !(body[0] === 0x89 && body[1] === 0x50) && !(body[0] === 0xff && body[1] === 0xd8)) return undefined;
  const key = createHash('sha256').update(body).digest('hex').slice(0, 16);
  const dir = join(o.cacheDir, 'thumbs');
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${(o.profile ?? 'default').replace(/[^a-z0-9_-]/gi, '_')}-${key}.img`);
  await writeFile(file, body);
  if (k.thumb && k.thumb.file !== file) await rm(k.thumb.file, { force: true }).catch(() => undefined);
  k.thumb = { file, key, from: r.thumb };
  return { file, key };
}

export interface ReadDeps {
  fetch?: Fetch;
}

export async function readStatus(ctx: { options: StatusOptions; now: number; signal?: AbortSignal; cacheDir: string; profile?: string | undefined }, deps: ReadDeps = {}): Promise<PrinterData> {
  const o = ctx.options;
  const backend: Backend = o.kind;
  const where = target(o);
  const base = { backend, at: ctx.now };
  if (!where) return { ...base, configured: false, name: o.name.trim() || hostOf(o.url.trim() || '?'), phase: 'idle' };
  const keyOf = `${ctx.profile ?? ''}|${backend}|${o.url.trim()}|${o.serial.trim()}`;
  let k = kept.get(keyOf);
  if (!k) kept.set(keyOf, (k = { memory: {} }));

  const conn = 'conn' in where ? where.conn : undefined;
  const signal = ctx.signal;
  const reading =
    backend === 'bambu'
      ? await readBambu({ host: (where as { host: string }).host, serial: o.serial.trim(), accessCode: o.accessCode.trim(), now: ctx.now, signal })
      : backend === 'octoprint'
        ? await readOctoPrint({ conn: conn!, signal, now: ctx.now, ...(deps.fetch ? { fetch: deps.fetch } : {}) })
        : await readMoonraker({ conn: conn!, signal, now: ctx.now, ...(deps.fetch ? { fetch: deps.fetch } : {}) });

  const settled = settle(k.memory, reading, ctx.now, o.finishedMs);
  k.memory = settled.memory;
  const name = o.name.trim() || reading.name || (conn ? hostOf(conn) : (where as { host: string }).host);
  const camera = rememberCamera(o.camera.trim() || reading.camera);
  // A thumbnail that fails to download is no reason to fail the read.
  const thumb = settled.job ? await keepThumb(k, reading, { conn, cacheDir: ctx.cacheDir, profile: ctx.profile, ...(signal ? { signal } : {}), ...(deps.fetch ? { fetch: deps.fetch } : {}) }).catch(() => undefined) : undefined;
  return {
    ...base,
    configured: true,
    name,
    phase: settled.phase,
    ...(settled.message ? { message: settled.message } : {}),
    ...(settled.job ? { job: settled.job } : {}),
    ...(reading.nozzle ? { nozzle: reading.nozzle } : {}),
    ...(reading.bed ? { bed: reading.bed } : {}),
    ...(reading.chamber ? { chamber: reading.chamber } : {}),
    ...(thumb ? { thumb } : {}),
    ...(camera ? { camera } : {}),
    ...(settled.announce ? { announce: true } : {}),
  };
}

/** Forgets every printer (tests). */
export function forgetStatus(): void {
  kept.clear();
}

export const statusSource = defineSource({
  id: 'status',
  name: L('3D printer', 'Impresora 3D', '3D-Drucker', '3D 打印机', '3D 印表機'),
  description: L(
    'A 3D printer on your network: Klipper (through Moonraker), OctoPrint or Bambu Lab in LAN mode. Add a profile for each printer.',
    'Una impresora 3D de tu red: Klipper (a través de Moonraker), OctoPrint o Bambu Lab en modo LAN. Añade un perfil por impresora.',
    'Ein 3D-Drucker in deinem Netz: Klipper (über Moonraker), OctoPrint oder Bambu Lab im LAN-Modus. Lege für jeden Drucker ein Profil an.',
    '局域网中的一台 3D 打印机：Klipper（通过 Moonraker）、OctoPrint 或局域网模式的 Bambu Lab。每台打印机添加一个配置。',
    '區域網路中的一台 3D 印表機：Klipper（透過 Moonraker）、OctoPrint 或區域網路模式的 Bambu Lab。每台印表機新增一個設定檔。',
  ),
  options: statusOptions,
  profiles: true,
  intervalMs: 5000,
  minIntervalMs: 2000,
  timeoutMs: 15_000,
  background: true,
  read: (ctx) => readStatus(ctx),
  alerts: ({ data, now }) => alertsOf(data, now),
  demo: ({ now, locale }) => demoStatus(now, locale),
});

/** The full-screen alerts of a printer: a failed print or the printer's own error, and a print that has just finished. */
export function alertsOf(d: PrinterData | undefined, now: number) {
  if (!d?.configured || d.demo) return [];
  const source = d.name;
  const job = d.job;
  if (d.phase === 'error') {
    return [
      {
        id: `error-${d.message ?? ''}`,
        level: 'warn' as const,
        title: L('Printer error', 'Error de la impresora', 'Druckerfehler', '打印机错误', '印表機錯誤'),
        ...(d.message ? { text: d.message } : {}),
        source,
        icon: 'triangle-alert',
      },
    ];
  }
  if (!job || !d.announce || job.endedAt === undefined) return [];
  const id = `${job.name}-${job.endedAt}`;
  if (d.phase === 'failed') {
    return [
      {
        id: `failed-${id}`,
        level: 'warn' as const,
        title: L('Print failed', 'La impresión ha fallado', 'Druck fehlgeschlagen', '打印失败', '列印失敗'),
        text: d.message ? `${job.name} · ${d.message}` : job.name,
        source,
        icon: 'circle-x',
      },
    ];
  }
  if (d.phase === 'finished' && now - job.endedAt < 15 * 60_000) {
    return [
      {
        id: `finished-${id}`,
        level: 'info' as const,
        title: L('Print finished', 'Impresión terminada', 'Druck fertig', '打印完成', '列印完成'),
        text: job.name,
        source,
        icon: 'bell',
        expiresAt: job.endedAt + 15 * 60_000,
      },
    ];
  }
  return [];
}

