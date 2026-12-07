// Native push (iOS/Android app). The web build keeps using the OneSignal web
// SDK from index.html; the app can't use web push, so it asks iOS/Android for a
// push token and the `account` function links it to this player in OneSignal
// with the same login id and group tags. Every push then reaches the app too.
import { isNative, nativePlatform } from './native';
import { invokeFunction } from './auth';
import { getClubId } from './clubScope';
import { hasRsvped } from './firstRun';

let lastRegistered = '';

/**
 * `ask`: show the permission prompt if it hasn't been answered. By default
 * only after this player's first RSVP, when alerts make sense to them.
 */
export async function registerNativePush(playerName: string, ask = hasRsvped()): Promise<void> {
  if (!isNative() || !playerName) return;
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
      if (!ask) return;
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') return;

    await PushNotifications.removeAllListeners();
    await PushNotifications.addListener('registration', async ({ value }) => {
      // Re-link after switching groups (each group has its own push tags).
      const key = `${getClubId() ?? ''}|${playerName}|${value}`;
      if (key === lastRegistered) return;
      lastRegistered = key;
      const { error } = await invokeFunction('account', {
        action: 'register-push',
        token: value,
        platform: nativePlatform(),
        sandbox: import.meta.env.DEV === true,
      });
      if (error) { lastRegistered = ''; console.log('Native push register error:', error); }
    });
    await PushNotifications.addListener('registrationError', (e) => console.log('Push registration failed:', e));
    // Tapping a notification opens the app; the app reloads its data on resume.
    await PushNotifications.register();
  } catch (e) {
    console.log('Native push unavailable:', e);
  }
}

/** Whether the native app may show notifications (for the Home "turn on alerts" nudge). */
export async function nativePushEnabled(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    return (await PushNotifications.checkPermissions()).receive === 'granted';
  } catch { return false; }
}
