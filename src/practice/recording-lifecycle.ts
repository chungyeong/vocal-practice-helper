export interface StoppableRecording<T> {
  stop(): Promise<T>;
}

export async function stopRecordingBeforePracticeTeardown<T>(
  recording: StoppableRecording<T>,
  stopPractice: () => Promise<void>
): Promise<T> {
  try {
    return await recording.stop();
  } finally {
    await stopPractice();
  }
}
