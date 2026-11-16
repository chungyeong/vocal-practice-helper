/** 'take' is a note made from one of the user's own takes (redesign-2026-11.md §6 R3-5). */
export type ReferenceOrigin = 'manual' | 'analysis' | 'take';

export interface ReferencePitchEvent {
  timeSec: number;
  midi: number | null;
  origin?: ReferenceOrigin;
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
  origin: ReferenceOrigin;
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
 * non-finite times after the finite ones (the order the store returns); non-finite times are ignored. A and B are read
 * as the stored times are written (rounded to the millisecond), like every other decision about what is inside.
 */
export function referenceEventsForSection(
  events: readonly ReferencePitchEvent[],
  section: { startSec: number; endSec: number }
): ReferencePitchEvent[] {
  const { startMs, endMs } = boundsOf(section);
  const finite = events.filter((event) => Number.isFinite(event.timeSec));
  const held = finite.filter((event) => toMillisecond(event.timeSec) <= startMs).at(-1);
  const inside = finite.filter((event) => toMillisecond(event.timeSec) > startMs && toMillisecond(event.timeSec) < endMs);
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
    (event.origin === undefined || event.origin === 'manual' || event.origin === 'analysis' || event.origin === 'take') &&
    (event.confidence === undefined || (Number.isFinite(event.confidence) && event.confidence >= 0 && event.confidence <= 1))
  );
}

function referencePriority(event: ReferencePitchEvent): number {
  return event.origin === 'analysis' ? 0 : 1;
}

/** A note made from a take: it holds from startSec to endSec at the original key. */
export interface GuideNote {
  startSec: number;
  endSec: number;
  midi: number;
}

interface SectionRange {
  startSec: number;
  endSec: number;
}

function toMillisecond(timeSec: number): number {
  return Number(timeSec.toFixed(3));
}

/** A and B as the stored times are written: rounded to the millisecond, so a time is inside or outside as it is stored. */
function boundsOf(section: SectionRange): { startMs: number; endMs: number } {
  return { startMs: toMillisecond(section.startSec), endMs: toMillisecond(section.endSec) };
}

function isInSection(event: ReferencePitchEvent, section: SectionRange): boolean {
  if (!Number.isFinite(event.timeSec)) {
    return false;
  }
  const { startMs, endMs } = boundsOf(section);
  const timeMs = toMillisecond(event.timeSec);
  return timeMs >= startMs && timeMs < endMs;
}

/** The event in effect just before the time: the last finite one stored before it (a later one in the list wins a tie). */
function lastEventBefore(events: readonly ReferencePitchEvent[], beforeMs: number): ReferencePitchEvent | null {
  let found: ReferencePitchEvent | null = null;
  for (const event of events) {
    if (Number.isFinite(event.timeSec) && toMillisecond(event.timeSec) < beforeMs && (found === null || toMillisecond(event.timeSec) >= toMillisecond(found.timeSec))) {
      found = event;
    }
  }
  return found;
}

function hasEventAt(events: readonly ReferencePitchEvent[], timeMs: number): boolean {
  return events.some((event) => Number.isFinite(event.timeSec) && toMillisecond(event.timeSec) === timeMs);
}

function inTimeOrder(events: readonly ReferencePitchEvent[]): ReferencePitchEvent[] {
  const finite = events.filter((event) => Number.isFinite(event.timeSec)).sort((left, right) => left.timeSec - right.timeSec);
  return [...finite, ...events.filter((event) => !Number.isFinite(event.timeSec))];
}

/**
 * The events that keep what is heard from B on as it was: when the change made what is held just before B another
 * note or a rest, the event that was held there before the change is put at B with its origin (none when an event
 * already sits at B or nothing changed). A change never moves the reference outside [A, B).
 */
function stateAtEnd(
  before: readonly ReferencePitchEvent[],
  after: readonly ReferencePitchEvent[],
  endMs: number,
  origin: ReferenceOrigin
): ReferencePitchEvent[] {
  if (!Number.isFinite(endMs) || hasEventAt(before, endMs)) {
    return [];
  }
  const was = lastEventBefore(before, endMs);
  if ((was?.midi ?? null) === (lastEventBefore(after, endMs)?.midi ?? null)) {
    return [];
  }
  return [was ? { ...was, timeSec: endMs } : { timeSec: endMs, midi: null, origin }];
}

/**
 * The 'take' events of the notes of a take inside a section: one note event per note, a rest where a note ends and no
 * note follows at once (an earlier note is cut where the next one starts, and a note ends at B at the latest), and a
 * rest at A when the first note starts later, so that a note held before A does not run into the section. Times are
 * rounded to the millisecond like every stored reference event. The notes must be in time order.
 */
export function guideEventsOf(notes: readonly GuideNote[], section: SectionRange): ReferencePitchEvent[] {
  if (notes.length === 0) {
    return [];
  }

  const events: ReferencePitchEvent[] = [];
  if (toMillisecond(notes[0].startSec) > toMillisecond(section.startSec)) {
    events.push({ timeSec: toMillisecond(section.startSec), midi: null, origin: 'take' });
  }
  notes.forEach((note, index) => {
    const startSec = toMillisecond(note.startSec);
    const endSec = toMillisecond(Math.min(note.endSec, section.endSec));
    events.push({ timeSec: startSec, midi: note.midi, origin: 'take' });
    const nextStartSec = index + 1 < notes.length ? toMillisecond(notes[index + 1].startSec) : null;
    if (nextStartSec === null || nextStartSec > endSec) {
      events.push({ timeSec: endSec, midi: null, origin: 'take' });
    }
  });
  return events;
}

/**
 * The reference events with those from A up to (not including) B replaced by the guide events. Every other event is
 * kept untouched, whatever its origin or time. A and B are compared as the stored times are written (rounded to the
 * millisecond), so a guide event inside never lands on the millisecond of a kept one. What is heard from B on stays as
 * it was: where the guide would change it, the event that was held there before is put at B. The events are not
 * validated here, so nothing after B is trimmed whatever the video length.
 */
export function replaceReferenceInSection(
  events: readonly ReferencePitchEvent[],
  section: SectionRange,
  guide: readonly ReferencePitchEvent[]
): ReferencePitchEvent[] {
  const kept = events.filter((event) => !isInSection(event, section));
  const added = guide.filter((event) => isInSection(event, section));
  const changed = [...kept, ...added];
  return inTimeOrder([...changed, ...stateAtEnd(events, changed, boundsOf(section).endMs, 'take')]);
}

/** Whether a note (not a rest) of the origin, or of any origin, sits from A up to (not including) B. */
export function hasReferenceNoteInSection(
  events: readonly ReferencePitchEvent[],
  section: SectionRange,
  origin?: ReferenceOrigin
): boolean {
  return events.some(
    (event) => event.midi !== null && isInSection(event, section) && (origin === undefined || event.origin === origin)
  );
}

/**
 * The events without those of the origin from A up to (not including) B, so no note of the origin is left there: a
 * note of the origin held in from before A is ended by a rest of that origin at A. What is heard from B on stays as
 * it was (the event held before B is put at B when it changed).
 */
export function removeOriginInSection(
  events: readonly ReferencePitchEvent[],
  section: SectionRange,
  origin: ReferenceOrigin
): ReferencePitchEvent[] {
  const { startMs, endMs } = boundsOf(section);
  const kept = events.filter((event) => !(isInSection(event, section) && event.origin === origin));
  const heldIn = hasEventAt(kept, startMs) ? null : lastEventBefore(kept, startMs);
  const ended = heldIn !== null && heldIn.origin === origin && heldIn.midi !== null
    ? [...kept, { timeSec: startMs, midi: null, origin }]
    : kept;
  return inTimeOrder([...ended, ...stateAtEnd(events, ended, endMs, origin)]);
}
