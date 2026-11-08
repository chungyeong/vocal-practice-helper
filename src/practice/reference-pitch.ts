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

const EXCURSION_SEMITONES = 7;
const EXCURSION_MAX_SEC = 0.3;
// A run that lasts 0.3 s up to float error is kept.
const EXCURSION_TIME_TOLERANCE_SEC = 1e-6;

/**
 * Returns the events with every short automatic-analysis excursion turned
 * into a gap: a run of consecutive finite-time `analysis` notes, each more
 * than 7 semitones from both the note just before the run and the note just
 * after it, lasting less than 0.3 s from its first event to the next event.
 * Neighbours that are gaps, non-finite times or the list ends never form an
 * excursion. Times, order and other fields are kept; the input is not changed.
 */
export function dropShortReferenceExcursions(events: readonly ReferencePitchEvent[]): ReferencePitchEvent[] {
  const dropped = new Array<boolean>(events.length).fill(false);
  // Every index is a candidate start, with neighbours read from the input.
  for (let start = 1; start < events.length; start += 1) {
    const end = shortExcursionEnd(events, start);
    if (end !== null) {
      dropped.fill(true, start, end);
    }
  }
  return events.map((event, index) => (dropped[index] ? { ...event, midi: null } : event));
}

/** The index just past the excursion that starts at `start`, or null when there is none to drop. */
function shortExcursionEnd(events: readonly ReferencePitchEvent[], start: number): number | null {
  const previousMidi = finiteNoteMidi(events[start - 1]);
  if (previousMidi === null) {
    return null;
  }

  let end = start;
  while (end < events.length && events[end].origin === 'analysis' && isFarFrom(finiteNoteMidi(events[end]), previousMidi)) {
    end += 1;
  }
  if (end === start || end === events.length) {
    return null;
  }

  const nextMidi = finiteNoteMidi(events[end]);
  if (nextMidi === null || !events.slice(start, end).every((event) => isFarFrom(event.midi, nextMidi))) {
    return null;
  }
  return events[end].timeSec - events[start].timeSec < EXCURSION_MAX_SEC - EXCURSION_TIME_TOLERANCE_SEC ? end : null;
}

function finiteNoteMidi(event: ReferencePitchEvent): number | null {
  return Number.isFinite(event.timeSec) ? event.midi : null;
}

function isFarFrom(midi: number | null, otherMidi: number): boolean {
  return midi !== null && Math.abs(midi - otherMidi) > EXCURSION_SEMITONES;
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
