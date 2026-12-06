// What Settings can offer for notifications (#89) on this browser. Pure, so it's unit tested.

/**
 * @param {{ push: boolean, ios: boolean, installed: boolean, permission?: string }} env
 *   push: the browser has service workers, PushManager and Notification.
 *   permission: Notification.permission.
 * @returns {'available' | 'install-first' | 'blocked' | 'unsupported'}
 */
export function pushAvailability({ push, ios, installed, permission }) {
  // iPhones and iPads only offer push to apps added to the Home Screen.
  if (!push) return ios && !installed ? 'install-first' : 'unsupported';
  if (permission === 'denied') return 'blocked';
  return 'available';
}

/** This browser, as pushAvailability takes it. */
export const browserEnv = () => ({
  push: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  ios: /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  installed: matchMedia('(display-mode: standalone)').matches || Boolean(navigator.standalone),
  permission: typeof Notification === 'undefined' ? undefined : Notification.permission,
});
