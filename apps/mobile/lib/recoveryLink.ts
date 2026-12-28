const RECOVERY_LINK_PREFIX = 'nsomex-connect://reset-password';

let pendingRecoveryUrl: string | null = null;
const recoveryUrlListeners = new Set<(url: string) => void>();

function isRecoveryUrl(url: string) {
  return url.toLowerCase().startsWith(RECOVERY_LINK_PREFIX);
}

/**
 * Capture recovery links at the app root so a warm-start URL is not lost
 * while Expo Router is mounting the reset-password screen.
 */
export function publishRecoveryUrl(url: string) {
  if (!isRecoveryUrl(url)) return;

  if (recoveryUrlListeners.size === 0) {
    pendingRecoveryUrl = url;
    return;
  }

  recoveryUrlListeners.forEach((listener) => listener(url));
}

export function consumePendingRecoveryUrl() {
  const url = pendingRecoveryUrl;
  pendingRecoveryUrl = null;
  return url;
}

export function subscribeToRecoveryUrls(listener: (url: string) => void) {
  recoveryUrlListeners.add(listener);
  return () => {
    recoveryUrlListeners.delete(listener);
  };
}
