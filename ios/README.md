# Backpiece iOS shell

Universal iPhone/iPad app loading the hosted Backpiece site in a persistent `WKWebView`. The web app keeps owning UI, sync, and API traffic (`POST /api` with `X-Backpiece: 1` and browser fetch metadata).

## Build

Source of truth: committed `ios/Backpiece.xcodeproj` (regenerate with `xcodegen generate --spec ios/project.yml` if needed).

| Configuration | Host |
| --- | --- |
| Debug (simulator) | `http://127.0.0.1:3000` when `BACKPIECE_HOST` is empty |
| Release | **Required** exact public DNS hostname in `BACKPIECE_HOST` (no scheme, port, or path). App fails closed when missing or invalid. |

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