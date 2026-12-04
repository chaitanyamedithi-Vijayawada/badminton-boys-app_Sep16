# CourtCrew Android: owner setup checklist

Same Capacitor shell as iOS (`android/`, Capacitor 8, targets Android 16 / API 36
as Google Play requires for new apps). Opens the live site with native push.

## ⏰ The 14-day rule (start this first)
New **personal** Play developer accounts must run a **closed test with at least
12 testers opted in for 14 days in a row** before they can apply for public
release. Google then reviews the request (a few days). To be public on Jan 1,
the closed test has to start by **about Dec 12**. Club members are perfect
testers, and a closed test is private, so it can start before multi-club ships.
(An *organization* account skips this rule but needs a D-U-N-S number, which
takes weeks, so personal + closed test is faster.)

## 1. Google Play developer account (you, once)
- https://play.google.com/console/signup — personal account, $25 USD one-time.
  Identity verification can take 1–3 days. Use courtcrew.support@gmail.com as the
  developer contact email.

## 2. Firebase for push (you, ~10 min)
- https://console.firebase.google.com → Add project "CourtCrew" (Analytics off).
- Add an Android app with package `net.badmintonboys.courtcrew`; download
  `google-services.json` and send it to Claude (or add it to Codemagic, step 4).
- Project settings → Service accounts → Generate new private key (JSON).
- OneSignal → the existing CourtCrew app → Settings → Platforms → **Google
  Android (FCM)** → upload that service-account JSON. Same OneSignal app as web
  and iOS, so every alert reaches Android too.

## 3. Play Console app (you, ~30 min)
- Create app: name **CourtCrew**, app, free.
- Fill the App content section using `docs/android/PLAY_LISTING.md` (privacy
  policy URL, data safety, ads = none, target audience 18+, app access = demo
  login, content rating questionnaire).
- Setup → API access: create a service account with **Release manager**
  permission, download its JSON (for Codemagic uploads).

## 4. Codemagic (same account as iOS)
- Code signing → Android → **generate a new upload keystore** named
  `courtcrew-upload`. Download a backup and keep it safe (Play App Signing holds
  the real app key, so a lost upload key can be reset, but it's slow).
- Environment variable groups:
  - `google_play`: `GCLOUD_SERVICE_ACCOUNT_CREDENTIALS` = the Play API JSON.
  - `firebase`: `GOOGLE_SERVICES_JSON` = `base64 -w0 google-services.json`.
- Run **Android → Google Play (closed testing)**. The first upload is a draft:
  finish it in Play Console (release notes, roll out).

## 5. Closed test
- Play Console → Testing → Closed testing → create a list of 12+ testers'
  Gmail addresses (club members), share the opt-in link, and make sure each
  one **opts in and installs**. Keep them for 14 days.
- After 14 days: Dashboard → Apply for production access.

## 6. Tell Claude
- The **SHA-256 fingerprint** of the app signing key (Play Console → Test and
  release → App integrity → App signing). Claude adds it to
  `/.well-known/assetlinks.json` so invite links open the app.
