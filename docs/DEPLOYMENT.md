# Cloudflare Pages + R2

## Why this split works

Pages supports native GitHub integration and automatically builds on pushes.
Its single-file limit is 25 MiB, so the game archives belong in R2, not Pages
or Git. The bundled browser runtime's largest file is about 12 MiB and can
remain on Pages. Pages serves only the generated `dist/` directory.

Use an R2 **custom domain** for production, not the rate-limited `r2.dev`
development endpoint. No Worker proxy is needed: browsers download directly
from R2 using CORS. Keep the website and worker/emulator code together on Pages;
only the large game/firmware payloads are cross-origin.

## 1. Prepare and upload media

See `media/README.md`. The private files must match `media/catalog.json`.
Upload using the provided multipart-capable AWS CLI helper, first as a dry run:

```text
python tools/assets.py upload --bucket YOUR-BUCKET --endpoint https://ACCOUNT-ID.r2.cloudflarestorage.com
python tools/assets.py upload --bucket YOUR-BUCKET --endpoint https://ACCOUNT-ID.r2.cloudflarestorage.com --execute
```

AWS CLI v2 must be installed for the actual upload. Use its normal credential
profile or environment variables. The helper does not take keys in arguments,
write credentials, delete remote files, change bucket settings or upload saves.
It verifies file hashes and uploads only the catalogued objects. No Cloudflare
credentials are needed by Pages itself for this static build.

The public download URL is different from the authenticated S3 API endpoint.
For example, `RTZ_ASSET_BASE_URL=https://assets.example.com/rtz` means objects
must be uploaded under the bucket's `rtz/` prefix. The upload helper accepts
`--prefix rtz` for that case. Leave the prefix empty when using the bucket root.

## 2. Configure R2 browser access

Connect your custom domain to the bucket. Set a CORS policy based on
`config/r2-cors.example.json`, replacing its example origins with the exact
website origins you will use. In R2's dashboard, paste the array under bucket
Settings > CORS Policy. Allow GET and HEAD, and expose the indicated headers.

Origins have no paths or trailing slash. Include `https://PROJECT.pages.dev`
if you will use it, and the final custom website hostname. Preview deployment
origins are different origins too: explicitly permit the previews you test,
or use `AllowedOrigins: ["*"]` for a genuinely public, credential-free download
bucket. CORS is not access control; public game objects are directly downloadable.

The site retains COOP `same-origin` and COEP `require-corp` for threaded console
cores. R2 fetches must succeed in CORS mode. A missing CORS response is a launch
failure, even if you can open the download URL directly in another tab.
If changing CORS on an already-cached custom domain, purge the old edge cache.

Objects have content-hashed paths and `Cache-Control: public,
max-age=31536000, immutable`. R2 can serve large objects even when the selected
Cloudflare plan will not cache that entire object at the CDN edge. Do not make
correctness depend on large-file edge caching. The browser's separate verified
download cache remains capped at 3 GiB and silently falls back when unavailable.

## 3. Connect GitHub to Pages

For a local two-origin preview of the same CORS arrangement, use two terminals:

```text
python tools/serve.py --assets-only --port 8769 --allow-origin http://127.0.0.1:8768
python tools/serve.py --port 8768 --asset-base-url http://127.0.0.1:8769/assets
```

This still uses real HTTP cross-origin media requests with the console isolation
headers enabled. The local asset server permits only the explicitly listed
additional origins; it does not expose private inputs to arbitrary websites.

1. Push this repository's `main` branch to your chosen GitHub repository.
2. In Cloudflare's Workers & Pages dashboard, choose **Pages**, then import an
   existing Git repository. Authorise the Cloudflare GitHub application for
   this repository. Do not create a Direct Upload project if you want the
   native Git integration.
3. Select `main` as production branch, framework preset None, repository-root
   build directory, and `dist` as the output directory.
4. Set build command `python3 tools/build.py && python3 tools/check.py`.
   `.python-version` requests Python 3.13; the tools require Python 3.10+.
5. Set `RTZ_ASSET_BASE_URL` to the public R2 custom-domain URL, optionally with
   the same prefix passed to the upload helper. Set it for Preview as well as
   Production if you enable preview builds.
6. Save and deploy. Pages will run those commands on every subsequent push
   to `main`. No Actions YAML, API token or wrangler configuration is required.
7. Attach the final website custom hostname, add it to R2 CORS and verify it
   before inviting players. An address change creates a new browser-save origin.

The repo is intentionally a static site, not a serverless application. Build
settings live in this guide and public `config/` files. GitHub credentials and
the one-time Pages repository authorisation belong in the provider dashboards,
not the code. Nothing in a local commit creates the GitHub or Pages project.

## 4. Updating the game media

1. Replace the relevant local private input or use `assets.py pack-port`.
2. Run `python tools/assets.py register --edition ultimate --crc` (substitute
   another edition as appropriate). This updates the catalog with actual hashes.
3. Upload the newly named objects **before** committing/pushing the catalog.
   `assets.py upload --edition ultimate ... --execute` limits the upload set.
4. Build/check locally, then commit the catalog and push. Pages deploys the new
   metadata. Every game start/switch/restart fetches that manifest afresh.

Old and new data never share a physical object URL. Keep old objects long
enough for Pages rollbacks and already-open pages; this helper never deletes
them. Do not overwrite a hashed object with different bytes. Browser integrity
checks fail closed rather than silently using a stale or corrupt game.

Launch profiles use stable logical asset IDs while the manifest gives the real,
hashed object URLs. The logical IDs are not extra R2 objects to upload. This
lets an already-open page accept a new media revision without falsely rejecting
the changed URL. A launch-profile change itself requires refreshing the page.

## Before public launch

- Verify R2 CORS from the actual production origin, not only with curl/HEAD.
- Launch all thirteen editions and both DOSBox choices on the deployed site.
- Check actual native save/reload and ZIP transfer on the supported browsers.
  Do not treat a successful emulator startup as a complete save/playthrough test.
- Confirm media/firmware distribution permissions and the emulator source/
  licence obligations described in `RUNTIMES.md`.
- Keep a save ZIP backup. Closing a tab can only perform best-effort final sync;
  Stop remains the reliable explicit final-sync path.

## Cloudflare references

- https://developers.cloudflare.com/pages/configuration/git-integration/
- https://developers.cloudflare.com/pages/configuration/build-configuration/
- https://developers.cloudflare.com/pages/platform/limits/
- https://developers.cloudflare.com/r2/buckets/public-buckets/
- https://developers.cloudflare.com/r2/buckets/cors/

These were checked when preparing this repository. The account/dashboard steps
still need to be performed by the owner; this repo has not been published.
