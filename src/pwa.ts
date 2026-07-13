export async function registerPwa(
  serviceWorker: Pick<ServiceWorkerContainer, 'register'> | undefined =
    typeof navigator === 'undefined' ? undefined : navigator.serviceWorker
): Promise<boolean> {
  if (!serviceWorker) {
    return false;
  }
  try {
    await serviceWorker.register('/sw.js', { scope: '/' });
    return true;
  } catch {
    return false;
  }
}
