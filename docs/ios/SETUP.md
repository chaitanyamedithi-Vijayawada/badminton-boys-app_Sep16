# CourtCrew iOS: owner setup checklist

The iOS app is a Capacitor shell (`ios/`) that opens the live site
(`https://badmintonboys.net`) with native push, haptics, status bar and Face ID
passkeys. Web deploys reach the app immediately; only native changes need a new
build. **Do not submit for App Store review until multi-club is done.**

## 1. Apple Developer Program (you, once)
- Enroll at https://developer.apple.com/programs/enroll/ ($99 USD/yr). Approval: 1–2 days.
- Note your **Team ID** (Membership details page, 10 characters).

## 2. App identifiers (you, ~10 min, https://developer.apple.com/account/resources)
- Identifiers → + → App IDs → `net.badmintonboys.courtcrew`, name CourtCrew.
  Turn on **Push Notifications** and **Associated Domains**.
- Keys → + → **Apple Push Notifications service (APNs)** → download the `.p8`
  (only downloadable once). Note its Key ID.

## 3. OneSignal (you, ~5 min)
- OneSignal dashboard → the existing CourtCrew app → Settings → Platforms →
  **Apple iOS (APNs)** → upload the `.p8`, Key ID, Team ID, bundle id
  `net.badmintonboys.courtcrew`. Same OneSignal app as web push, so every
  existing alert also reaches the iOS app.

## 4. Tell Claude your Team ID
Claude replaces `APPLE_TEAM_ID` in `public/.well-known/apple-app-site-association`
(needed for Face ID passkeys inside the app) and deploys the `account` function.

## 5. App Store Connect (you, ~15 min, https://appstoreconnect.apple.com)
- My Apps → + → New App: iOS, name **CourtCrew**, bundle id above, SKU `courtcrew`.
- Users and Access → Integrations → App Store Connect API → generate a key
  (role: App Manager). Download the `.p8`, note Issuer ID and Key ID.
- App Privacy: answer from `docs/ios/APP_STORE_LISTING.md`.
- Privacy Policy URL: `https://badmintonboys.net/privacy.html`.
- Support email: courtcrew.support@gmail.com (Support URL can be the privacy page).

## 6. Cloud build with Codemagic (no Mac needed)
- Sign up at https://codemagic.io with GitHub, add this repository.
- Team settings → Integrations → App Store Connect → add the API key from step 5,
  name it `courtcrew-asc`.
- App settings → Environment variables: `APP_STORE_APPLE_ID` = the numeric
  Apple ID of the app (App Store Connect → App Information).
- Start the **iOS → TestFlight** workflow. The build appears in TestFlight in
  ~15 minutes; invite club members as testers.

## 7. Before App Store submission
- Multi-club finished and live.
- Review notes and demo login filled in (`docs/ios/APP_STORE_LISTING.md`).
- Screenshots: 6.9" iPhone (1320×2868), at least 3.
