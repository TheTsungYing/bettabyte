/**
 * Moments the renderer turns into short effects: a ripple where the fish gulped air, a bubble
 * from its gills, a ring where the owner tapped the glass, the splash of pellets landing. The
 * sim only records them; a fixed ring, overwritten oldest first, so nothing is allocated.
 */
export type SimEventKind = 'gulp' | 'bubble' | 'tap' | 'splash';

export interface SimEvent {
  /** Increases by one per event; 0 marks a slot never used. */
  seq: number;
  kind: SimEventKind;
  timeSec: number;
  x: number;
  y: number;
  z: number;
}

export interface EventSink {
  emit(kind: SimEventKind, x: number, y: number, z: number): void;
}

export const EVENT_CAPACITY = 16;

export interface EventLog extends EventSink {
  readonly events: readonly Readonly<SimEvent>[];
  /** Sequence number of the newest event (0 before any). */
  readonly latest: number;
  /** Time stamped on events emitted from now on. */
  setTime(timeSec: number): void;
}

export function createEventLog(): EventLog {
  const events: SimEvent[] = [];
  for (let i = 0; i < EVENT_CAPACITY; i++) {
    events.push({ seq: 0, kind: 'tap', timeSec: 0, x: 0, y: 0, z: 0 });
  }
  let latest = 0;
  let now = 0;
  return {
    events,
    get latest() {
      return latest;
    },
    setTime(timeSec) {
      now = timeSec;
    },
    emit(kind, x, y, z) {
      latest += 1;
      const event = events[latest % EVENT_CAPACITY] as SimEvent;
      event.seq = latest;
      event.kind = kind;
      event.timeSec = now;
      event.x = x;
      event.y = y;
      event.z = z;
    },
  };
}
