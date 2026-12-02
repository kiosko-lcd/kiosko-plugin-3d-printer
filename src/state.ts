/**
 * What the source remembers of each printer between reads, and the panel's
 * phase made from it and the latest reading:
 *
 * - when a print ended (the printer says so only on Moonraker, and only
 *   from its history), so a finished print stays on the panel for
 *   `finishedMs` and then gives way to "idle";
 * - that a print that was going on and is gone was finished or cancelled:
 *   OctoPrint goes back to "Operational" either way, with the file still
 *   selected, at 100 % or not.
 *
 * A print found already over when Kiosko starts, with no time it ended,
 * counts as ended then: it shows for `finishedMs`, but without an alert
 * (it's not news).
 */
import type { Reading } from './backends/reading.ts';
import { jobName } from './http.ts';
import type { Job, Phase } from './types.ts';

export interface Memory {
  /** The file of the print going on at the last read, if any. */
  active?: string;
  activeProgress?: number;
  /** The print that ended, its phase and when. */
  ended?: { file: string; phase: 'finished' | 'cancelled' | 'failed'; at: number; job: Job; seen: boolean };
}

export interface Settled {
  phase: Phase;
  job?: Job;
  message?: string;
  memory: Memory;
  /** The end was seen happening (not found already over when Kiosko started): worth an alert. */
  announce?: boolean;
}

const isEnded = (s: Reading['status']): s is 'finished' | 'cancelled' | 'failed' => s === 'finished' || s === 'cancelled' || s === 'failed';

function jobOf(r: Reading): Job | undefined {
  const j = r.job;
  if (!j) return undefined;
  const { file, ...rest } = j;
  return { name: jobName(file), ...rest };
}

export function settle(prev: Memory | undefined, r: Reading, now: number, finishedMs: number): Settled {
  const m: Memory = { ...prev };
  const job = jobOf(r);
  const file = r.job?.file;
  const message = r.message;
  const out = (phase: Phase, j: Job | undefined, announce?: boolean): Settled => ({ phase, ...(j ? { job: j } : {}), ...(message ? { message } : {}), memory: m, ...(announce ? { announce } : {}) });

  if (r.status === 'preparing' || r.status === 'printing' || r.status === 'paused') {
    m.active = file;
    if (job?.progress !== undefined) m.activeProgress = job.progress;
    delete m.ended;
    return out(r.status, job);
  }

  if (r.status === 'error' || r.status === 'offline') {
    // A print cut short by the printer's own failure is a failed print.
    if (r.status === 'error' && m.active) {
      const at = now;
      m.ended = { file: m.active, phase: 'failed', at, job: { name: jobName(m.active), ...(m.activeProgress !== undefined ? { progress: m.activeProgress } : {}), endedAt: at }, seen: true };
      delete m.active;
      delete m.activeProgress;
    }
    return out(r.status, undefined);
  }

  if (isEnded(r.status) && file) {
    const same = m.ended?.file === file && m.ended.phase === r.status;
    const seen = same ? m.ended!.seen : m.active === file;
    const at = (same ? m.ended!.at : undefined) ?? r.job?.endedAt ?? now;
    m.ended = { file, phase: r.status, at, job: { ...job!, endedAt: at }, seen };
    delete m.active;
    delete m.activeProgress;
    return now - at <= finishedMs ? out(r.status, m.ended.job, seen) : out('idle', undefined);
  }

  // Idle. A print that was going on and is gone: finished at 100 %, else cancelled (OctoPrint).
  if (m.active) {
    const done = (job?.progress ?? m.activeProgress ?? 0) >= 0.999;
    // What the reading still says of it, with the last progress seen where it no longer says (OctoPrint clears it on cancel).
    const ended: Job = { name: jobName(m.active), ...(m.activeProgress !== undefined ? { progress: m.activeProgress } : {}), ...(job && r.job?.file === m.active ? Object.fromEntries(Object.entries(job).filter(([, v]) => v !== undefined)) : {}) };
    m.ended = { file: m.active, phase: done ? 'finished' : 'cancelled', at: now, job: { ...ended, ...(done ? { progress: 1, leftMs: 0 } : {}), endedAt: now }, seen: true };
    delete m.active;
    delete m.activeProgress;
    return out(m.ended.phase, m.ended.job, true);
  }
  // Still showing the one that ended, while its time lasts and nothing else was loaded.
  if (m.ended && now - m.ended.at <= finishedMs && (!file || file === m.ended.file)) return out(m.ended.phase, m.ended.job, m.ended.seen);
  return out('idle', undefined);
}
