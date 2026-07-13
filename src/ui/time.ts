export function formatPracticeTime(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const minutes = Math.floor(tenths / 600);
  const secondsPart = Math.floor((tenths % 600) / 10);
  return `${String(minutes).padStart(2, '0')}:${String(secondsPart).padStart(2, '0')}.${tenths % 10}`;
}

export function parsePracticeTime(value: string): number | null {
  const trimmed = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  const matched = /^(\d+):(\d{2})(?:\.(\d))?$/.exec(trimmed);
  if (!matched) {
    return null;
  }
  const minutes = Number(matched[1]);
  const seconds = Number(matched[2]);
  const tenths = Number(matched[3] ?? 0);
  if (seconds >= 60) {
    return null;
  }
  return minutes * 60 + seconds + tenths / 10;
}
