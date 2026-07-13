export interface ReferencePitchEvent {
  timeSec: number;
  midi: number;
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
    byTime.set(timeSec, { timeSec, midi: event.midi });
  }

  return [...byTime.values()].sort((left, right) => left.timeSec - right.timeSec);
}

export function heldReferenceMidiAt(
  events: readonly ReferencePitchEvent[],
  sourceTimeSec: number | null,
  semitoneShift: number
): number | null {
  if (sourceTimeSec === null) {
    return null;
  }

  let held: ReferencePitchEvent | null = null;
  for (const event of events) {
    if (event.timeSec > sourceTimeSec) {
      break;
    }
    held = event;
  }

  return held ? held.midi + semitoneShift : null;
}

function isValidReferencePitchEvent(event: ReferencePitchEvent, sourceDurationSec: number): boolean {
  return (
    Number.isFinite(sourceDurationSec) &&
    sourceDurationSec >= 0 &&
    Number.isFinite(event.timeSec) &&
    event.timeSec >= 0 &&
    event.timeSec <= sourceDurationSec &&
    Number.isInteger(event.midi) &&
    event.midi >= MIN_REFERENCE_MIDI &&
    event.midi <= MAX_REFERENCE_MIDI
  );
}
