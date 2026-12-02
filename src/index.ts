/**
 * Your 3D printer on the panel: the print going on, how far it is and when
 * it will be done, the model and the webcam; a full-screen alert when it
 * fails, and a reminder to take the part off when it's done. From Klipper
 * (Moonraker), OctoPrint or a Bambu Lab printer in LAN mode, on your local
 * network: no cloud, no account. One source profile per printer.
 */
import { definePlugin } from '@kiosko/sdk';
import { camera } from './camera.ts';
import { L, LANGUAGES } from './i18n.ts';
import { job } from './job.ts';
import { statusSource } from './source.ts';
import { VERSION } from './version.ts';

export { camera, job, statusSource };

export default definePlugin({
  id: '3d-printer',
  name: L('3D printer', 'Impresora 3D', '3D-Drucker', '3D 打印机', '3D 印表機'),
  version: VERSION,
  description: L(
    'Your 3D printer on the panel: the print going on with its model, progress, time left and when it will be done, the layer and the temperatures, and the webcam. A full-screen alert when a print fails, and a reminder to take the part off when it is done. Klipper (Moonraker: Mainsail, Fluidd), OctoPrint and Bambu Lab in LAN mode, on your network, no cloud.',
    'Tu impresora 3D en el panel: la impresión en curso con su modelo, el progreso, cuánto queda y a qué hora termina, la capa y las temperaturas, y la cámara. Una alerta a pantalla completa si una impresión falla, y un aviso para retirar la pieza cuando termina. Klipper (Moonraker: Mainsail, Fluidd), OctoPrint y Bambu Lab en modo LAN, en tu red, sin nube.',
    'Dein 3D-Drucker auf dem Panel: der laufende Druck mit Modell, Fortschritt, Restzeit und Fertigstellungszeit, Schicht und Temperaturen, und die Webcam. Ein Vollbild-Alarm, wenn ein Druck fehlschlägt, und eine Erinnerung, das Teil abzunehmen, wenn er fertig ist. Klipper (Moonraker: Mainsail, Fluidd), OctoPrint und Bambu Lab im LAN-Modus, in deinem Netz, ohne Cloud.',
    '3D 打印机上副屏：正在进行的打印，包括模型、进度、剩余时间与完成时刻、当前层和温度，以及摄像头画面。打印失败时全屏提醒，打印完成后提醒你取下模型。支持 Klipper（Moonraker：Mainsail、Fluidd）、OctoPrint 和局域网模式的 Bambu Lab，全部在局域网内，不经过云端。',
    '3D 印表機上面板：正在進行的列印，包括模型、進度、剩餘時間與完成時刻、目前層數和溫度，以及攝影機畫面。列印失敗時全螢幕提醒，列印完成後提醒你取下模型。支援 Klipper（Moonraker：Mainsail、Fluidd）、OctoPrint 和區域網路模式的 Bambu Lab，全部在區域網路內，不經過雲端。',
  ),
  author: 'Loksly',
  license: 'MIT',
  homepage: 'https://github.com/kiosko-lcd/kiosko-plugin-3d-printer#readme',
  repository: 'https://github.com/kiosko-lcd/kiosko-plugin-3d-printer',
  icon: 'printer',
  sdk: '^0.2.0',
  platforms: ['linux', 'darwin', 'win32'],
  languages: LANGUAGES,
  permissions: { network: ['user'] },
  resources: { memoryMb: 30, cpu: 'low' },
  widgets: [job, camera],
  sources: [statusSource],
  templates: [
    {
      id: 'printer',
      name: L('3D printer', 'Impresora 3D', '3D-Drucker', '3D 打印机', '3D 印表機'),
      icon: 'printer',
      wide: [
        { x: 0, y: 0, w: 0.62, h: 1, widgets: ['job'] },
        { x: 0.62, y: 0, w: 0.38, h: 1, widgets: ['camera'], chrome: 'bare' },
      ],
      square: [
        { x: 0, y: 0, w: 1, h: 0.55, widgets: ['camera'], chrome: 'bare' },
        { x: 0, y: 0.55, w: 1, h: 0.45, widgets: [['job', { picture: 'none' }]] },
      ],
      tall: [
        { x: 0, y: 0, w: 1, h: 0.4, widgets: ['camera'], chrome: 'bare' },
        { x: 0, y: 0.4, w: 1, h: 0.6, widgets: ['job'] },
      ],
    },
  ],
});
