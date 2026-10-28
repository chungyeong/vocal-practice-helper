export interface ReferencePitchEvent {
  timeSec: number;
  midi: number | null;
  origin?: 'manual' | 'analysis';
  confidence?: number;
}

const MIN_REFERENCE_MIDI = 24;
const MAX_REFERENCE_MIDI = 108;

export function normalizeReferencePitchEvents(
  events: readonly ReferencePitchEvent[],
  sourceDurationSec: number
): ReferencePitchEvent[] {
  const byTime = new Map<number, ReferencePitchEvent>();

  for (const event of events) {
    if (!isValidReferencePitchEvent(event, sourceDurationSec)) {
      continue;
    }

    const timeSec = Number(event.timeSec.toFixed(3));
    const normalized = {
      timeSec,
      midi: event.midi,
      ...(event.origin === undefined ? {} : { origin: event.origin }),
      ...(event.confidence === undefined ? {} : { confidence: event.confidence })
    } satisfies ReferencePitchEvent;
    const existing = byTime.get(timeSec);
    if (!existing || referencePriority(normalized) >= referencePriority(existing)) {
      byTime.set(timeSec, normalized);
    }
  }

  return [...byTime.values()].sort((left, right) => left.timeSec - right.timeSec);
}

export interface HeldReference {
  /** The held note transposed by the semitone shift. */
  midi: number;
  /** A legacy event without an origin is manual. */
  origin: 'manual' | 'analysis';
}

/**
 * Returns the reference note held at the source time with its origin: the
 * last event at or before it. Events must be in time order with any
 * non-finite times after the finite ones (the order the store returns);
 * non-finite times are ignored. An unknown or non-finite source time, a gap
 * or a time before the first event holds no reference.
 */
export function heldReferenceAt(
  events: readonly ReferencePitchEvent[],
  sourceTimeSec: number | null,
  semitoneShift: number
): HeldReference | null {
  if (sourceTimeSec === null || !Number.isFinite(sourceTimeSec)) {
    return null;
  }

  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const timeSec = events[middle].timeSec;
    if (Number.isFinite(timeSec) && timeSec <= sourceTimeSec) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  const held = low > 0 ? events[low - 1] : null;
  if (!held || held.midi === null) {
    return null;
  }
  return { midi: held.midi + semitoneShift, origin: held.origin ?? 'manual' };
}

/** The MIDI note of heldReferenceAt, or null when no reference is held. */
export function heldReferenceMidiAt(
  events: readonly ReferencePitchEvent[],
  sourceTimeSec: number | null,
  semitoneShift: number
): number | null {
  return heldReferenceAt(events, sourceTimeSec, semitoneShift)?.midi ?? null;
}

function isValidReferencePitchEvent(event: ReferencePitchEvent, sourceDurationSec: number): boolean {
  return (
    Number.isFinite(sourceDurationSec) &&
    sourceDurationSec >= 0 &&
    Number.isFinite(event.timeSec) &&
    event.timeSec >= 0 &&
    event.timeSec <= sourceDurationSec &&
    (event.midi === null || (Number.isInteger(event.midi) && event.midi >= MIN_REFERENCE_MIDI && event.midi <= MAX_REFERENCE_MIDI)) &&
    (event.origin === undefined || event.origin === 'manual' || event.origin === 'analysis') &&
    (event.confidence === undefined || (Number.isFinite(event.confidence) && event.confidence >= 0 && event.confidence <= 1))
  );
}

function referencePriority(event: ReferencePitchEvent): number {
  return event.origin === 'analysis' ? 0 : 1;
}
