export interface PracticeLifecyclePorts {
  session: { stop(): void };
  warmup: { stop(): void };
  pitchMonitor: { stop(): Promise<void> };
}

export async function stopPracticeLifecycle(ports: PracticeLifecyclePorts): Promise<void> {
  ports.session.stop();
  ports.warmup.stop();
  await ports.pitchMonitor.stop();
}
