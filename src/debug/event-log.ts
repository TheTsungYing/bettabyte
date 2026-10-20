export interface EventEntry {
  kind: string;
  /** Wall-clock time (ms since epoch) of the first occurrence; entries stay ordered by it. */
  firstMs: number;
  /** Wall-clock time of the latest occurrence. */
  timeMs: number;
  count: number;
  text: string;
  /** Pointer coordinates in client pixels; NaN for entries without a point. */
  x: number;
  y: number;
}

export interface EventLog {
  /** Appends a one-off event. */
  push(kind: string, text: string, timeMs: number): void;
  /**
   * Records a high-frequency pointer event. Merges into the latest entry of the same kind
   * when only other pointer events came after it and the burst has not gone quiet.
   */
  pushPoint(kind: string, x: number, y: number, text: string, timeMs: number): void;
  /** Entries from oldest to newest. */
  entries(): EventEntry[];
}

export const EVENT_LOG_CAPACITY = 12;
/** A pause longer than this starts a new pointer entry, so separate bursts stay visible. */
export const POINT_MERGE_GAP_MS = 2000;

export function createEventLog(capacity = EVENT_LOG_CAPACITY): EventLog {
  // Preallocated ring: pointer events arrive at display rate and must not allocate.
  const ring: EventEntry[] = Array.from({ length: capacity }, () => ({
    kind: '',
    firstMs: 0,
    timeMs: 0,
    count: 0,
    text: '',
    x: Number.NaN,
    y: Number.NaN,
  }));
  let next = 0;
  let size = 0;

  const at = (age: number): EventEntry =>
    ring[(next - 1 - age + capacity) % capacity] as EventEntry;

  function append(kind: string, text: string, timeMs: number, x: number, y: number): void {
    const entry = ring[next] as EventEntry;
    entry.kind = kind;
    entry.firstMs = timeMs;
    entry.timeMs = timeMs;
    entry.count = 1;
    entry.text = text;
    entry.x = x;
    entry.y = y;
    next = (next + 1) % capacity;
    size = Math.min(size + 1, capacity);
  }

  return {
    push(kind, text, timeMs) {
      append(kind, text, timeMs, Number.NaN, Number.NaN);
    },
    pushPoint(kind, x, y, text, timeMs) {
      for (let age = 0; age < size; age++) {
        const entry = at(age);
        if (Number.isNaN(entry.x)) break;
        if (entry.kind !== kind) continue;
        if (timeMs - entry.timeMs > POINT_MERGE_GAP_MS) break;
        entry.timeMs = timeMs;
        entry.count++;
        entry.text = text;
        entry.x = x;
        entry.y = y;
        return;
      }
      append(kind, text, timeMs, x, y);
    },
    entries() {
      const out: EventEntry[] = [];
      for (let age = size - 1; age >= 0; age--) out.push(at(age));
      return out;
    },
  };
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

/** Local wall-clock time as HH:MM:SS.mmm. */
export function formatClock(timeMs: number): string {
  const d = new Date(timeMs);
  return `${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}.${pad(d.getMilliseconds(), 3)}`;
}

export function formatEntry(entry: EventEntry): string {
  const parts = [formatClock(entry.firstMs), entry.kind];
  if (entry.count > 1) {
    parts.push(`x${entry.count}/${((entry.timeMs - entry.firstMs) / 1000).toFixed(1)}s`);
  }
  if (entry.text !== '') parts.push(entry.text);
  if (!Number.isNaN(entry.x)) parts.push(`${Math.round(entry.x)},${Math.round(entry.y)}`);
  return parts.join(' ');
}

const MAX_VALUE_CHARS = 60;

/** Shows a raw value with its JS type, e.g. `0.75 (number)` or `"1" (string)`. */
export function describeValue(value: unknown): string {
  let shown: string;
  try {
    // Strings unescaped: Lively's playback payload is itself JSON and escaping it is unreadable.
    shown = typeof value === 'string' ? `"${value}"` : (JSON.stringify(value) ?? String(value));
  } catch {
    shown = String(value);
  }
  if (shown.length > MAX_VALUE_CHARS) shown = `${shown.slice(0, MAX_VALUE_CHARS - 1)}…`;
  return `${shown} (${typeof value})`;
}
