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

/**
 * Copies of the reference events a section of the song covers (redesign §6 R3-1 take.reference): the last event at or
 * before the start, which is the note held when the section begins (a gap included), and every event inside the
 * section (after the start, before the end). At the original pitch, as stored. Events must be in time order with any
 * non-finite times after the finite ones (the order the store returns); non-finite times are ignored.
 */
export function referenceEventsForSection(
  events: readonly ReferencePitchEvent[],
  section: { startSec: number; endSec: number }
): ReferencePitchEvent[] {
  const finite = events.filter((event) => Number.isFinite(event.timeSec));
  const held = finite.filter((event) => event.timeSec <= section.startSec).at(-1);
  const inside = finite.filter((event) => event.timeSec > section.startSec && event.timeSec < section.endSec);
  return (held ? [held, ...inside] : inside).map((event) => ({ ...event }));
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
 * The note after the run must be held: every finite-time event from it until
 * 0.3 s later (or the end of the list) is a note within 7 semitones of it, so
 * a leap note is kept and only a short spike right after it is dropped.
 * Scanning left to right, each start tries ends one by one while its events
 * stay far from the previous note and the run stays under 0.3 s, and drops the
 * shortest run that qualifies. A dropped event counts as a gap, so the note
 * after it is never dropped against it. Neighbours that are gaps, non-finite
 * times or the list ends never form an excursion. Times, order and other
 * fields are kept; the input is not changed.
 */
export function dropShortReferenceExcursions(events: readonly ReferencePitchEvent[]): ReferencePitchEvent[] {
  const dropped = new Array<boolean>(events.length).fill(false);
  for (let start = 1; start < events.length; start += 1) {
    if (dropped[start - 1]) {
      continue;
    }
    const end = shortExcursionEnd(events, start);
    if (end !== null) {
      dropped.fill(true, start, end);
    }
  }
  return events.map((event, index) => (dropped[index] ? { ...event, midi: null } : event));
}

/** The index just past the shortest excursion that starts at `start`, or null when there is none to drop. */
function shortExcursionEnd(events: readonly ReferencePitchEvent[], start: number): number | null {
  const previousMidi = finiteNoteMidi(events[start - 1]);
  if (previousMidi === null) {
    return null;
  }

  for (let end = start + 1; end < events.length; end += 1) {
    const last = events[end - 1];
    if (
      last.origin !== 'analysis'
      || !isFarFrom(finiteNoteMidi(last), previousMidi)
      || !(events[end].timeSec - events[start].timeSec < EXCURSION_MAX_SEC - EXCURSION_TIME_TOLERANCE_SEC)
    ) {
      return null;
    }
    const nextMidi = finiteNoteMidi(events[end]);
    if (
      nextMidi !== null
      && events.slice(start, end).every((event) => isFarFrom(event.midi, nextMidi))
      && isHeldNote(events, end, nextMidi)
    ) {
      return end;
    }
  }
  return null;
}

/** Whether every finite-time event less than 0.3 s after the note `midi` at `index` is a note within 7 semitones of it. */
function isHeldNote(events: readonly ReferencePitchEvent[], index: number, midi: number): boolean {
  const startSec = events[index].timeSec;
  for (let later = index + 1; later < events.length; later += 1) {
    const event = events[later];
    if (!Number.isFinite(event.timeSec)) {
      continue;
    }
    if (!(event.timeSec - startSec < EXCURSION_MAX_SEC - EXCURSION_TIME_TOLERANCE_SEC)) {
      return true;
    }
    if (event.midi === null || isFarFrom(event.midi, midi)) {
      return false;
    }
  }
  return true;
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
