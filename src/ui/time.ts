export function formatPracticeTime(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const minutes = Math.floor(tenths / 600);
  const secondsPart = Math.floor((tenths % 600) / 10);
  return `${String(minutes).padStart(2, '0')}:${String(secondsPart).padStart(2, '0')}.${tenths % 10}`;
}
