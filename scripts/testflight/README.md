# Backpiece TestFlight (manual, guarded)

Manual release helpers for **internal TestFlight only** by default. Nothing here runs in CI, schedules jobs, or submits to App Review.

## Prerequisites

- macOS with **Xcode 27.2** selected (`xcode-select -p`)
- Integrated project at `ios/Backpiece.xcodeproj` (universal iOS/iPadOS 17+, Release `BACKPIECE_HOST` required)
- Hosted web app published at the same hostname (`/privacy`, `/support`)
- For `validate` / `upload --external-beta` only: App Store Connect **team** API key on disk at `~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8` plus env `ASC_KEY_ID` and `ASC_ISSUER_ID` (never commit the key file)

## Environment (Release archive)

Set before `plan` or `archive`:

| Variable | Example | Notes |
| --- | --- | --- |
| `BACKPIECE_HOST` | `app.example.com` | Lowercase hostname only — no `https://`, port, or path |
| `PRODUCT_BUNDLE_IDENTIFIER` | `com.example.backpiece` | Must match the app record |
| `DEVELOPMENT_TEAM` | `A123456789` | 10-character team ID |
| `MARKETING_VERSION` | `1.0.0` | Three-part version |
| `CURRENT_PROJECT_VERSION` | `42` | Unique build string |

Optional hosted notice contact (web build, not used by this script):

- `NEXT_PUBLIC_BACKPIECE_OPERATOR`
- `NEXT_PUBLIC_BACKPIECE_SUPPORT_EMAIL`

## Commands

```sh
# Preview the exact archive invocation (safe anywhere)
node scripts/testflight/release.mjs plan

# Interactive Mac only — each step types a challenge string
node scripts/testflight/release.mjs archive            # optional: --provision
node scripts/testflight/release.mjs validate
node scripts/testflight/release.mjs upload             # internal-only via testFlightInternalTestingOnly

# External beta upload (standard App Store Connect IPA; still no App Review submit)
node scripts/testflight/release.mjs upload --external-beta
```

Artifacts land under `~/Library/Developer/Backpiece-TestFlight/<team>/<bundle>/<version>-<build>/`.

Flow:

1. **archive** — `xcodebuild archive` + local `export` IPA (not uploaded)
2. **validate** — `xcrun altool --validate-app` on that IPA; writes `validated.sha256`
3. **upload** (default) — `xcodebuild -exportArchive` with `testFlightInternalTestingOnly` (upload to internal testers only)
4. **upload --external-beta** — `altool --upload-app` on the exported IPA (eligible for external groups after separate App Store Connect steps)

Safeguards: TTY + non-CI, Xcode 27.2 check, fingerprint binds archive/export to validation, one upload attempt per build directory, no overwrite of an existing build folder.

## Tests

```sh
node --test scripts/testflight/release.test.mjs
```

Uses fixtures only — no Xcode, network, or Apple credentials.

## Apple references (checked Dec 2026)

- [Upload builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/) — Xcode 26+ SDK to upload; altool / Transporter supported
- [Upcoming requirements](https://developer.apple.com/news/upcoming-requirements/) — Xcode 26 / SDK minimum since Apr 2026
- [TestFlight overview](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/) — external first-build review; 90-day testing window
- [Invite external testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/) — internal-only Xcode uploads cannot join external groups
- [App privacy details](https://developer.apple.com/app-store/app-privacy-details/) — Nutrition Label accuracy
- [5.1.1(v) account deletion](https://developer.apple.com/support/offering-account-deletion-in-your-app/) — in-app initiation; manual review path must be explained