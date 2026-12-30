# Backpiece iOS shell

Universal iPhone/iPad app loading the hosted Backpiece site in a persistent `WKWebView`. The web app keeps owning UI, sync, and API traffic (`POST /api` with `X-Backpiece: 1` and browser fetch metadata).

## Build

Source of truth: committed `ios/Backpiece.xcodeproj` (regenerate with `xcodegen generate --spec ios/project.yml` if needed).

| Configuration | Host |
| --- | --- |
| Debug (simulator) | `http://127.0.0.1:3000` when `BACKPIECE_HOST` is empty and bundle mode is off |
| Release | **Local hybrid only** — `Origin.configured` loads `BackpieceWeb/index.html` from the app bundle. No `BACKPIECE_HOST` remote workspace in Release builds. |
| API origin | Release: **`BACKPIECE_API_BASE`** (verified HTTPS origin). Bundle generation also accepts `BACKPIECE_API_HOST` or loopback: `BACKPIECE_MOBILE_LOOPBACK=1 npm run mobile:bundle` → `http://127.0.0.1:3000`. Never infer API from `BACKPIECE_HOST` or bundle id. |

```bash
npm run build
BACKPIECE_API_HOST='api.example.com' npm run mobile:bundle
# or debug-only loopback:
BACKPIECE_MOBILE_LOOPBACK=1 npm run mobile:bundle
xcodebuild ... BACKPIECE_BUNDLE_MODE=local BACKPIECE_API_BASE='https://api.example.com' ...
```

Bundled clients authenticate with **Bearer tokens** stored in the **Keychain** (`sessionRead` / `sessionWrite` bridge actions). Web browsers still use HttpOnly cookies.

The shipped `BackpieceWeb` folder is served at a fixed app-local origin (`backpiece-bundle://localhost/`) via `WKURLSchemeHandler`, so Next’s root-absolute `/_next` and `/brand` asset URLs resolve without rewriting generated chunks. API traffic still uses `BackpieceAPIBase` / `BackpieceAPIHost` only.

Icons: `node ios/icons.mjs` (optional; assets are committed).

### Simulator (unsigned)

```bash
xcodebuild -project ios/Backpiece.xcodeproj -scheme Backpiece \
  -destination 'platform=iOS Simulator,name=iPhone 27.2' \
  -derivedDataPath /tmp/BPDerived -jobs 3 \
  CODE_SIGNING_ALLOWED=NO test
```

### Archive (unsigned compile check)

```bash
xcodebuild -project ios/Backpiece.xcodeproj -scheme Backpiece \
  -configuration Release -destination 'generic/platform=iOS' \
  BACKPIECE_HOST='your-published-host.example' \
  PRODUCT_BUNDLE_IDENTIFIER='com.example.backpiece' \
  DEVELOPMENT_TEAM='' MARKETING_VERSION=3.0 CURRENT_PROJECT_VERSION=1 \
  CODE_SIGNING_ALLOWED=NO CODE_SIGN_STYLE=Automatic archive
```

TestFlight/release owners set `DEVELOPMENT_TEAM`, signing, and the real `BACKPIECE_HOST` at archive time.

Password AutoFill uses WebKit’s normal page flows; there is **no** `webcredentials` associated-domain entitlement until the hosted site publishes Apple App Site Association (not present on web today).

### TestFlight / beta without server APNs keys

These are separate concerns:

| Piece | What it is |
| --- | --- |
| **App capability** | `aps-environment` in entitlements + Push Notifications capability on the App ID / provisioning profile. Lets the device obtain an APNs **device token** after explicit user opt-in. |
| **Server provider** | `.p8` key (or certs) and `NOTIFICATIONS_*` secrets on the **backend** to send payloads. Not required to compile, archive, or install a beta. |

**Supported beta path without server credentials:** enable Push on the App ID, ship with `aps-environment` (Debug `development`, Release `production`), keep registration **opt-in only** via `pushEnable`. If token registration fails (unsigned simulator, profile without push, etc.), native code clears the attempt and returns an error to JS — the WebView is unaffected. In-app notifications still work; **do not** call server dispatch until APNs secrets exist.

When the backend adds provider keys, the web owner binds tokens from `pushEnable` / `pushStatus`; no native change required beyond signing.

### UI tests (simulator)

Requires `npm run dev -- --hostname 127.0.0.1`, then:

```bash
xcodebuild -project ios/Backpiece.xcodeproj -scheme Backpiece \
  -destination 'platform=iOS Simulator,name=iPhone 27.2' \
  -derivedDataPath /tmp/BPDerived CODE_SIGNING_ALLOWED=NO test
```

Runs unit tests plus XCUITest coverage (offline retry, missing-host screen, feed/images/keyboard, iPad landscape). Offline cases use `BACKPIECE_TEST_HOST` (Debug only).

Same-origin images, scripts, and styles load inside the shell; `http`/`https` link taps outside the pinned host open in Safari (e.g. Google Calendar). In-app payments remain simulation/API unless a future build adds Stripe-hosted redirect.

## JS bridge

Handler: `window.webkit.messageHandlers.backpiece.postMessage(payload)`  
Uses `WKScriptMessageHandlerWithReply` — return value is a Promise (resolves object, rejects `Error` string).

Push actions require `actor: String(currentUser.id)` (opaque id, not a credential). Call `pushDisable` on logout/account switch before another user can enroll.

| `action` | Body | Success |
| --- | --- | --- |
| `share` | `text?`, `url?` (same-origin path or absolute on configured host), `name?`, `base64?` (png only for image) | `{ ok: true }` or `{ ok: false, cancelled: true }` |
| `exportFile` | `name`, `base64` | `.png`, `.pdf`, `.csv`, `.ics` — validated magic bytes, max 32 MiB, raw base64 |
| `previewPDF` | `name`, `base64` | Quick Look, markup disabled, no open-in-other-app |
| `calendar` | `title`, `start`, `end`, `location?`, `notes?` | ISO-8601 dates; system calendar editor only (no read access) |
| `pushEnable` | `actor` | Two-step: in-app **Continue**, then system permission. `{ ok, token?, environment, topic }` — no token if `actor` binding mismatch |
| `pushDisable` | — | `{ ok: true }` |
| `pushStatus` | `actor` | `{ ok, enabled, token?, environment, topic }` — `enabled: false` without token when actor ≠ stored binding |

Listen for `window.dispatchEvent(new Event('backpiece-push-change'))` after native push state changes.

Photos, camera, and Files use standard `<input type="file">` (no separate bridge). Apple Pencil: WebKit pointer/Scribble and system Markup on previews — no native drawing surface.

APNs cold start: notification `userInfo.url` must be a same-origin path resolved against the configured host.