# Bundled workspace (generated)

Not committed. After `npm run build`, run:

```sh
BACKPIECE_API_BASE='https://<verified-api-host>' npm run mobile:bundle
```

Local verification only: `BACKPIECE_MOBILE_LOOPBACK=1 npm run mobile:bundle`.

Release archive requires the same explicit `BACKPIECE_API_BASE` (HTTPS origin). Do not use `BACKPIECE_HOST`, bundle id hostnames, or repo test defaults (`api.backpiece.app`) as the API. `BACKPIECE_HOST` is for App Store Connect / marketing URLs only.