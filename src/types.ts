/**
 * A printer as the panel sees it, whatever it runs: what the source reads
 * from Moonraker, OctoPrint or a Bambu Lab printer, made into one shape.
 * Plain data (it crosses to screens painted in threads of their own): times
 * are epoch ms, temperatures °C, never an address with its credentials.
 */

/** What the printer is doing, in the panel's words. */
export type Phase =
  /** Nothing to print: ready, standby, operational. */
  | 'idle'
  /** The API answers but the printer behind it is off (OctoPrint without its printer, Klipper starting). */
  | 'offline'
  /** Heating, homing, levelling: a print has started but no plastic is laid yet. */
  | 'preparing'
  | 'printing'
  | 'paused'
  /** Done, and still on the bed. */
  | 'finished'
  /** Stopped by the user. */
  | 'cancelled'
  /** The print stopped on an error. */
  | 'failed'
  /** The printer itself is in trouble (Klipper shut down, OctoPrint lost its board), whatever the print. */
  | 'error';

/** The phases with a print going on. */
export const ACTIVE: readonly Phase[] = ['preparing', 'printing', 'paused'];
/** The phases of a print that has just ended. */
export const ENDED: readonly Phase[] = ['finished', 'cancelled', 'failed'];

export type Backend = 'moonraker' | 'octoprint' | 'bambu';

export interface Temp {
  now: number;
  /** 0 = off. */
  target: number;
}

export interface Job {
  /** The file's name without its folder and extension: "benchy_0.2mm_PLA". */
  name: string;
  /** 0..1. */
  progress?: number;
  /** When it started. */
  startedAt?: number;
  /** Printing time so far, without pauses. */
  elapsedMs?: number;
  /** Time left, the best guess the printer or the slicer offers. */
  leftMs?: number;
  layer?: number;
  layers?: number;
  /** When it finished, failed or was cancelled. */
  endedAt?: number;
}

/** A picture the source keeps in its cache folder for the widgets to decode: the slicer's thumbnail of the model. */
export interface Thumb {
  /** Path in the plugin's cacheDir. */
  file: string;
  /** Changes with the picture. */
  key: string;
}

export interface PrinterData {
  /** An address (and what the backend needs) is set. */
  configured: boolean;
  backend: Backend;
  /** What to call it on the panel: the source's name option, the printer's own name, or its host. */
  name: string;
  phase: Phase;
  /** The printer's own words for an error or a pause, when it gives them. */
  message?: string;
  job?: Job;
  nozzle?: Temp;
  bed?: Temp;
  chamber?: Temp;
  thumb?: Thumb;
  /** A webcam snapshot address (a JPEG). */
  camera?: string;
  /** The print's end was seen happening here (not found already over when Kiosko started): worth an alert. */
  announce?: boolean;
  /** When this was read. */
  at: number;
  /** Sample data: the widgets paint their own pictures. */
  demo?: boolean;
}
