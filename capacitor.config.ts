import type { CapacitorConfig } from '@capacitor/cli';

// Native iOS/Android shell for CourtCrew.
//
// By default the app opens the live site (badmintonboys.net) inside the native
// shell, so:
//  - Face ID passkeys keep working (their relying party is badmintonboys.net),
//  - a web deploy reaches the app straight away, with no new store review.
// Set CAP_BUNDLED=1 when running `npx cap sync` to ship the built `dist/`
// inside the app instead (offline start, but passkeys won't work there).
const APP_URL = process.env.CAP_APP_URL || 'https://badmintonboys.net';
const bundled = process.env.CAP_BUNDLED === '1';

const config: CapacitorConfig = {
  appId: process.env.CAP_APP_ID || 'net.badmintonboys.courtcrew',
  appName: 'CourtCrew',
  webDir: 'dist',
  ...(bundled ? {} : { server: { url: APP_URL, cleartext: false } }),
  ios: {
    // The web app handles safe areas itself (env(safe-area-inset-*)).
    contentInset: 'never',
    backgroundColor: '#0b1020',
    limitsNavigationsToAppBoundDomains: false,
  },
  android: {
    backgroundColor: '#0b1020',
  },
  plugins: {
    SystemBars: {
      // Expose safe-area insets to CSS on Android too, so env(safe-area-inset-*) works.
      insetsHandling: 'css',
    },
    SplashScreen: {
      launchShowDuration: 800,
      launchAutoHide: true,
      backgroundColor: '#0b1020',
      showSpinner: false,
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
