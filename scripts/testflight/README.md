# Backpiece TestFlight (manual, guarded)

Manual helpers for uploading builds to **TestFlight**. Nothing runs in CI, bills automatically, submits for **public App Store sale**, or enables **automatic tester invitations**.

## Which upload path?

| Goal | Command | Apple behavior |
| --- | --- | --- |
| **Artist / friend beta (default)** | `upload` after `validate` | Standard App Store Connect binary via `altool --upload-app`. Eligible for **external** tester groups (email or public link). Not a store release. [Invite external testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/) |
| **App Store Connect team only** | `upload --internal-only` | Xcode upload with `testFlightInternalTestingOnly`. Build is marked **internal** and **cannot** be added to external groups. Same Apple doc, “Builds uploaded as TestFlight Internal Only…” |

Uploading a build does **not** publish on the App Store. External testing still requires adding the build to an external group and (for the first build on a version) **TestFlight App Review** — separate from a store submission.

After upload, in App Store Connect:

1. TestFlight → external group → Add build.  
2. Leave **“Automatically notify testers”** unchecked unless you intend to email everyone immediately.  
3. After beta review approval, use **Notify Testers** when ready ([same doc](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/)).

## Minimum contact / legal inputs (external beta)

Before the first external build review, App Store Connect needs (owner-supplied — not invented in repo):

| Field | Where |
| --- | --- |
| Privacy Policy URL | App Information + hosted `https://<BACKPIECE_HOST>/privacy` |
| Support URL | App Information + hosted `https://<BACKPIECE_HOST>/support` |
| Beta App Description | TestFlight → Test Information (required) |
| Feedback Email | TestFlight → Test Information (TestFlight feedback + invite reply-to) |
| Beta App Review contact (name, +country phone, email) | TestFlight App Review detail / API `BetaAppReviewDetail` |
| Copyright / trade name | App Information when creating the record ([add a new app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/)) |

Optional web env on publish: `NEXT_PUBLIC_BACKPIECE_OPERATOR`, `NEXT_PUBLIC_BACKPIECE_SUPPORT_EMAIL`.

## Prerequisites

- macOS with **Xcode 27.2** (`xcode-select -p`)
- Integrated native shell in this repo: `ios/Backpiece.xcodeproj` (universal iOS/iPadOS **17.0+**, `TARGETED_DEVICE_FAMILY=1,2`, no Mac Catalyst), `ios/README.md` for WKWebView, bridge, and push notes. The release script only checks that `ios/Backpiece.xcodeproj/project.pbxproj` exists.
- No **webcredentials** associated-domain entitlement or hosted AASA file is required for TestFlight archive/upload (Password AutoFill uses normal web flows; see `ios/README.md`).
- Hosted app at the same hostname (`/privacy`, `/support`)
- `validate` / default `upload`: team API key at `~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8` plus `ASC_KEY_ID`, `ASC_ISSUER_ID`

## Environment (Release archive)

| Variable | Notes |
| --- | --- |
| `BACKPIECE_API_BASE` | **Required.** Verified HTTPS API origin only (e.g. `https://api.your-operator.example`). Not `BACKPIECE_HOST`, not Apple bundle id / `app.backpiece.app`, not repo test defaults. Re-run `npm run mobile:bundle` with the same value before archive. |
| `BACKPIECE_HOST` | Marketing / legal site hostname only (privacy & support URLs in App Store Connect) — **not** API traffic |
| `PRODUCT_BUNDLE_IDENTIFIER` | Matches app record |
| `DEVELOPMENT_TEAM` | 10-character team ID |
| `MARKETING_VERSION` | Matches Xcode (default **3.0** in `ios/project.yml`; `1.0.0` also valid) |
| `CURRENT_PROJECT_VERSION` | Unique build string |

## Commands

```sh
node scripts/testflight/release.mjs plan
node scripts/testflight/release.mjs archive            # optional: --provision
node scripts/testflight/release.mjs validate
node scripts/testflight/release.mjs upload               # external TestFlight (default)

node scripts/testflight/release.mjs upload --internal-only   # ASC team testers only
```

Artifacts: `~/Library/Developer/Backpiece-TestFlight/<team>/<bundle>/<version>-<build>/`.

Safeguards: TTY, no CI, Xcode 27.2, fingerprint + `upload-audience.txt` binds validate to upload audience, one upload per directory, export plists cannot mix internal-only with external upload.

## Tests

```sh
node --test scripts/testflight/release.test.mjs
```

## Apple references (Dec 2026)

- [Upload builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/)
- [TestFlight overview](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)
- [Invite external testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/) — internal-only builds excluded from external groups; auto-notify optional
- [Provide test information](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-test-information/) — beta description + feedback email