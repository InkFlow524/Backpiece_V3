# Backpiece public website

Marketing site for [backpiece.app](https://backpiece.app). This branch is isolated from the V3 application and iOS work.

## Pages

- `/` landing
- `/product` product overview
- `/preview` iPhone and iPad previews
- `/beta` beta interest form
- `/privacy` privacy policy
- `/terms` terms
- `/support` support

Contact: `ryan@backpiece.app`

## Run

```sh
npm ci
env -u DATABASE_URL npm run dev
```

The beta form stores submissions in Postgres when `DATABASE_URL` is set, and in local PGlite otherwise.

## DNS

Keep Google Workspace email records unchanged:

- MX `smtp.google.com`
- SPF, DKIM (`google._domainkey`), DMARC, and Google site verification TXT records

Point only the website records at the published host. Do not replace MX or mail TXT records.
