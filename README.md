# Snap Copy Ops

[Web build](#web-build) · [API environment](#api-environment) · [Rocky Linux 9](#rocky-linux-9) ·
[Nginx](#nginx-reference-configuration) · [Deployment](#deployment) ·
[Verification and rollback](#verify-and-roll-back) · [Privacy Policy](#privacy-policy) · [License](#license)

This guide covers the production deployment of [Snap Copy](https://snapcopy.cc/) [2.0.0](VERSION).
The [web app](https://github.com/ricardosaracino/snap-copy-web) and
[API](https://github.com/ricardosaracino/snap-copy-api) repositories contain the application code,
local setup instructions and example environment files. Build each component in its own checkout.
This repository contains the production configuration, deployment guide and local checks.
Pushing a change here does not deploy it.

## Production layout

Cloudflare sends HTTPS requests to Nginx on the Rocky Linux 9 Droplet. Nginx serves the Angular
build and sends requests under `/api/v2/` to the NestJS service on the same host.

| Component                                 | Production setting                |
|-------------------------------------------|-----------------------------------|
| Public site                               | `https://snapcopy.cc`             |
| Public API base                           | `https://snapcopy.cc/api/v2`      |
| SSH host                                  | `ssh.snapcopy.cc`                 |
| [Nginx site](#copy-the-nginx-site)        | `/etc/nginx/conf.d/snapcopy.conf` |
| Static site                               | `/var/www/snapcopy/ui`            |
| API upstream                              | `http://127.0.0.1:3000`           |
| systemd unit                              | `snapcopy-api`                    |
| API working directory                     | `/opt/snapcopy/api`               |
| [API settings](#copy-the-api-environment) | `/opt/snapcopy/api/.env`          |

**Check compatibility before upgrading.** This guide covers Standard Share and Secure Share v2.
Use matching web and API builds. Before switching from an older transfer format, stop accepting
new transfers and let active ones expire. The API does not migrate earlier encrypted manifests or
object directories. Older Standard transfers without a valid `access.json` return `404`, preview
paths have changed and non-UUID links no longer work.

## Web build

Set the following value in `snap-copy-web/.env` or the build shell. It is the default for both
sharing modes. Shell values take precedence. Rebuild the app after changing it.

```dotenv
API_BASE_URL=/api/v2
```

Standard Share uses `/api/v2`, Secure Share uses `/api/v2/secure` and support requests use
`/api/v2/mail`. Nginx removes the `/api/v2` prefix before forwarding requests. Share links
still open the web app at `/download/:uuid` or `/secure/download/:uuid`. The API base URL goes
into public JavaScript. Keep token values, mail settings, file limits and retention settings
on the server.

### CORS and transfer headers

The same-origin configuration needs no CORS changes. The API exposes `Transfer-Expires-At`
and `Date` on active transfer responses.
Keep the upstream `Date` and `Transfer-Expires-At` headers intact, including on `HEAD` responses.
The browser uses them to check transfer access. It reads each file's own `expiresAt` separately.

If you use a separate origin, build with its full API URL and allow it in the document CSP's
`connect-src`. Configure the API or reverse proxy to allow the specific web origin, handle
`OPTIONS` preflights, allow `GET`, `HEAD`, `POST`, `PUT` and `DELETE`, and accept the request
headers the app uses, including `Authorization` and `Content-Type`. Preserve the exposed response
headers. Exposing headers alone does not grant cross-origin access.

## API environment

Run `node dist/main.js` with `WorkingDirectory=/opt/snapcopy/api` and `NODE_ENV=production`
in the `snapcopy-api` systemd unit. Check the Node.js requirements for the
[web build](https://github.com/ricardosaracino/snap-copy-web#getting-started) and the
[API](https://github.com/ricardosaracino/snap-copy-api#local-development).
Keep the API port private. The service takes a port number, so check the host firewall and
Droplet network rules even when Nginx connects over loopback.

The [API environment template](config/.env.example) contains the default limits, storage paths
and a placeholder for the Mailtrap Email Sending API token. Keep the real `.env` on the server,
readable only by the service account and administrators. Environment variables supplied by
the service take precedence over the file.

### Copy the API environment

From the local `snap-copy-ops` root, stage the template on the server. Stop if the copy fails.

```bash
scp config/.env.example root@ssh.snapcopy.cc:/root/snapcopy.env.next
```

**On an existing installation**, the commands below keep the current `MAILTRAP_API_TOKEN`
line and replace all other file settings. Check the template against your storage paths,
limits and other overrides before proceeding. The token must be on one line starting with
`MAILTRAP_API_TOKEN=`. If systemd supplies it instead, omit the `grep` line.

On the server as root, run the following in `/opt/snapcopy/api` during a maintenance window.
The first copy preserves the current file owner and permissions. The restart briefly
interrupts both sharing modes.

```bash
cd /opt/snapcopy/api &&
  cp -p .env .env.next &&
  sed '/^MAILTRAP_API_TOKEN=/d' /root/snapcopy.env.next > .env.next &&
  grep '^MAILTRAP_API_TOKEN=.' .env >> .env.next &&
  cp -p .env .env.previous &&
  mv -f .env.next .env &&
  systemctl restart snapcopy-api
```

Run the [API and transfer checks](#api-and-transfer-access) for Standard and Secure Share.
If startup or verification fails, restore the backup on the server from `/opt/snapcopy/api`
and repeat the checks.

```bash
cp -p .env.previous .env && systemctl restart snapcopy-api
```

**For a first installation**, run this on the server as root in `/opt/snapcopy/api` instead.
Replace `snapcopy` with the systemd service account if it differs.

```bash
cd /opt/snapcopy/api &&
  test ! -e .env &&
  install -m 0600 -o snapcopy /root/snapcopy.env.next .env
```

Replace the placeholder in the server's `.env` before starting the API. Use a verified
sending domain and a working support mailbox.

### API settings

- Give the service account access to both storage directories. Use owner-only permissions (`0700`) and keep the directories separate, outside the public web root and build directories,
  with no symlinks in their paths. Set `WEB_ROOT` to the actual static directory.
- Reserve space for metadata, temporary files, deployments and other applications. Both modes
  share the storage and concurrency limits. Before upgrading, move any custom budget from
  `SECURE_STORAGE_BYTES` to `MAX_STORAGE_BYTES`. The API ignores the old variable and defaults
  to 10 GiB across both modes.
- Set retention in minutes. Each file expires independently after upload completion. Successful
  sender operations can extend transfer access. Failed requests, recipient activity and status
  checks do not renew access. Expired files become unavailable before periodic cleanup removes them.
- If you change `PORT`, update both upstream URLs and the verification commands. When increasing
  `MAX_FILE_BYTES`, check the body limit at each proxy, including the CDN.

See the [API configuration table](https://github.com/ricardosaracino/snap-copy-api#configuration)
for defaults and validation rules.

## Rocky Linux 9

### Optional video previews

Run this one-time setup on the Droplet before stopping the API. Enable
[Rocky's CRB and EPEL repositories](https://docs.rockylinux.org/teams/rel_eng/repo/), add
RPM Fusion Free, then install its
[FFmpeg package](https://download1.rpmfusion.org/free/el/updates/9/x86_64/repoview/ffmpeg.html).

| Step                        | Command on the Droplet                                                                          |
|-----------------------------|-------------------------------------------------------------------------------------------------|
| Install DNF plugins         | `sudo dnf install -y dnf-plugins-core`                                                          |
| Enable CRB                  | `sudo dnf config-manager --set-enabled crb`                                                     |
| Enable EPEL                 | `sudo dnf install -y epel-release`                                                              |
| Enable RPM Fusion Free      | `sudo dnf install -y https://mirrors.rpmfusion.org/free/el/rpmfusion-free-release-9.noarch.rpm` |
| Install FFmpeg              | `sudo dnf install -y ffmpeg`                                                                    |
| Confirm executable location | `command -v ffmpeg`                                                                             |
| Verify installation         | `/usr/bin/ffmpeg -version`                                                                      |

Check that `FFMPEG_PATH` in the [API environment template](config/.env.example) matches the
absolute path printed by `command -v ffmpeg` before copying the settings.

Verify that the service account can execute FFmpeg. If the binary is missing, the API logs a
warning once per process and accepts video uploads with both thumbnail URLs set to `null`.
Images and GIFs continue to use Sharp. Video support depends on the installed FFmpeg build.

## Nginx reference configuration

Use [snapcopy.conf](config/snapcopy.conf) inside the `http` block of `/etc/nginx/nginx.conf`.
Keep the global `mime.types` include, the origin certificate and private key on the server,
and any existing default-server rejection blocks. On the server, run `nginx -V` from any
directory to check for the HTTP substitution and gzip static modules. Enable Cloudflare's
public HTTPS redirect and keep TLS between Cloudflare and the origin.

### Copy the Nginx site

From the local `snap-copy-ops` root, stage the file outside the active `conf.d/*.conf` pattern.
Stop if the copy fails. When changing the API prefix, wait for the [build switch](#switch-builds)
before installing the staged file.

```bash
scp config/snapcopy.conf root@ssh.snapcopy.cc:/etc/nginx/conf.d/snapcopy.conf.next
```

On the server as root, back up the current site in `/etc/nginx/conf.d`, then install, test
and reload it. Skip the `cp` line on first installation. A successful reload keeps existing
connections open.

```bash
cd /etc/nginx/conf.d &&
  cp -p snapcopy.conf snapcopy.conf.previous &&
  mv -f snapcopy.conf.next snapcopy.conf &&
  nginx -t && systemctl reload nginx
```

Check the [public site](#public-site) and [both sharing modes](#api-and-transfer-access).
If validation, reload or verification fails, restore the previous site on the server from
`/etc/nginx/conf.d` and repeat the checks. On first installation, move the failed file back
to `snapcopy.conf.next` instead of restoring a backup, then test and reload.

```bash
cp -p snapcopy.conf.previous snapcopy.conf && nginx -t && systemctl reload nginx
```

### Routing and response headers

Apply the [validation and reload steps](#validate-nginx) before switching to a build that uses
CSP nonces. Exclude all HTML entry points from third-party script injection, analytics and
session recording. A visitor can switch to Secure Share without loading another document.

The homepage and privacy policy serve their prerendered HTML, and direct download URLs get the client
shell. Nginx forwards `/api/v2/transfer/:uuid` as `/transfer/:uuid` and
`/api/v2/secure/transfer/:uuid` as `/secure/transfer/:uuid`. Requests under `/api/` that omit
the version or specify an unsupported version return `404` without serving the web app. Nginx streams
uploads and downloads, forwards the `Authorization` header and preserves API errors
and cache headers. Allow `HEAD` through the proxy and CDN so status checks reach the API.
Keep `Date` and `Transfer-Expires-At` on responses for active transfers. Whole-transfer
deletion at `DELETE /api/v2/transfer/:uuid` and `DELETE /api/v2/secure/transfer/:uuid` leaves no
deadline. Keep Cloudflare caching disabled for `/api/v2/*` and configure
the origin to accept client IPs only from trusted proxies before forwarding `$remote_addr`.

The 102 MiB request limit applies to `/api/v2/upload/:uuid` and `/api/v2/secure/upload/:uuid`.
The API checks the multipart request length and the incoming bytes independently. It allows
64 KiB for framing above the Standard file limit or Secure transfer limit, subject to available
storage. Keep request buffering disabled so the API can return `413` before the upload finishes.
The default 100,000,000-byte file, encryption overhead, optional Secure preview and multipart
framing must fit together in one request. The API has no separate preview size limit.
For larger previews or a higher `MAX_FILE_BYTES`, check the combined request size and adjust
the upload limit here and at every upstream proxy as needed. Other paths allow 1 MiB. See the
[Nginx request body limit](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size).

By default the API allows 1,000 originals and 1 GiB per transfer. Standard and Secure
share 10 GiB of storage, 16 simultaneous uploads and 10,000 active transfers. Configure these
limits in the API environment. Each request uploads one original.

`expires -1` gives all HTML files and the metadata files (`security.txt`, `robots.txt`, `sitemap.xml`,
`llms.txt`, `ard.json`, and `assetlinks.json`) `Cache-Control: no-cache` so clients revalidate after
deployment. All HTML locations disable ETags and modification-date validation so a conditional
request receives a fresh HTTP 200 response, keeping the CSP nonce and HTML together.
The HTML locations replace all nonce placeholders with `$request_id`, matching the CSP header.
Nginx's substitution filter defaults to `text/html`. The `gzip_static off` setting prevents precompressed HTML
from bypassing substitution. Ordinary response gzip can remain enabled. The deployed Nginx build
includes `--with-http_sub_module`. Retain that module when upgrading. See the
[Nginx substitution filter reference](https://nginx.org/en/docs/http/ngx_http_sub_module.html).
Keep Cloudflare caching disabled for HTML. Cache rules must not override this behavior or the
metadata files' revalidation policy. The exact locations for these metadata files return HTTP 404
if the corresponding file is missing instead of falling back to the Angular client shell.

The JavaScript source-map location serves root-level `.js.map` files as `application/json` and
returns HTTP 404 when a map is missing. See the
[Nginx types reference](https://nginx.org/en/docs/http/ngx_http_core_module.html#types).

Keep security headers at server level. Under Nginx's default inheritance rules, a location with its
own `add_header` directives won't inherit the server's headers. Using `always` includes the headers
on error responses too. See the [Nginx headers reference](https://nginx.org/en/docs/http/ngx_http_headers_module.html).

### Origin compression

Gzip is enabled only for the HTML entrypoints and hashed JavaScript/CSS assets. Nginx always
includes `text/html` among its gzip types. The explicit types cover JavaScript and CSS. Level 6
balances compression and CPU work, and responses smaller than 1 KiB are skipped. `gzip_proxied any`
permits compression when a proxy supplies a `Via` header, while `gzip_vary on` adds
`Vary: Accept-Encoding`. See the [Nginx gzip reference](https://nginx.org/en/docs/http/ngx_http_gzip_module.html).

HTML nonce substitution runs before response compression. Keep `gzip_static off` on all HTML
locations so precompressed files cannot bypass substitution. API, media, and metadata locations
keep their existing behavior.

This reduces transfer from Nginx to Cloudflare for fresh HTML and static asset cache misses.
Cloudflare still chooses the browser-facing encoding separately. Apply the configuration once
using the [validation and reload steps](#validate-nginx). Normal releases reuse the same
configuration.

### Static asset caching

Production builds already use `outputHashing: "all"`. The cache rules match the generated
eight-character hashes, including mixed-case chunk names, in root-level JavaScript/CSS and
font/image filenames under `/media/`. `expires 1y` sends `Cache-Control: max-age=31536000` and an
`Expires` date one year ahead. Browsers can reuse these assets on repeat visits. Content changes
produce new filenames. Never overwrite a hashed asset with different content at the same URL.
Missing matched assets return HTTP 404 without a long cache lifetime or the Angular client shell.

The fixed filenames `favicon.ico`, `icon.png`, `icon.svg`, `snap-scrape.svg`, and `social-preview.jpg` use
`expires -1`, which sends `Cache-Control: no-cache`. Browsers can store them but must revalidate
before reuse, allowing updates at the same URL. An unchanged image can return HTTP 304. HTML keeps
its separate fresh-response policy so CSP nonces match. Source-map handling and backend API cache
headers remain unchanged. Using `expires` in these locations preserves all six server-level
security headers on Nginx 1.20.1.

Keep Cloudflare's Browser Cache TTL set to **Respect Existing Headers** and retain the HTML and
API cache exclusions. A broad cache rule must not override the revalidation policies. Existing
Cloudflare copies may still carry their old cache headers after an Nginx reload. Purge the affected
static asset URLs once, then check those exact public URLs again. Purging Cloudflare does not clear
copies already in visitors' browsers. See [Cloudflare's cache TTL guidance](https://developers.cloudflare.com/cache/how-to/edge-browser-cache-ttl/)
and [purging by URL](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-single-file/).

These are server configuration changes. Applying them does not require rebuilding or recopying
the Angular application. The [Lighthouse cache-lifetime insight](https://developer.chrome.com/docs/performance/insights/cache)
expects at least 30 days for cacheable subresources. This policy gives hashed assets a year while
keeping fixed-name resources current. Third-party resources retain their provider's cache policy.

### CSP compatibility

All app pages use same-origin scripts and connections. Only the worker response adds
[`wasm-unsafe-eval`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src#unsafe_webassembly_execution)
to allow WebAssembly compilation. Inspect the
[worker response policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy#csp_in_workers)
as well as the document policy. The
postbuild validator requires the nonce placeholder on the root and executable inline scripts,
including scripts inside templates. It rejects fixed or mismatched nonces, inline event handlers,
JavaScript URLs, and unsupported script types. It doesn't change HTML bytes or script timing.
`style-src 'unsafe-inline'` allows prerendered and runtime Angular/Optimus styles. The image rules
allow upload previews and generated images, and `media-src data:` supports the fallback that keeps
the device awake. See [Angular's CSP guidance](https://angular.dev/best-practices/security#content-security-policy).

Use the same [document CSP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy)
for every entry point. Both Standard Share and the privacy policy can lead to
the secure key prompt without another HTML request. Keep edge protections that operate without
injecting JavaScript into the app. Check the final HTML at the edge as well as at the origin.

The reference OpenSSL-enabled Nginx 1.20.1 build's
[`$request_id` implementation](https://github.com/nginx/nginx/blob/release-1.20.1/src/http/ngx_http_variables.c#L2054)
uses 16 OpenSSL-generated random bytes, encoded as hexadecimal. Recheck the nonce generator when
changing the Nginx version or build. Never replace the response nonce with a fixed value or copy
the script hash from a console error. Injected scripts can change between requests.

Application bundles remain external files. Only the tiny generated startup scripts stay inline.
Normal releases deploy the complete validated browser output. Nginx generates nonces at request
time. The build stores only the placeholder. Apply the substitution configuration once before
deploying the first build that uses it. The same configuration also serves previous builds with
external startup scripts, so restoring an earlier complete build doesn't require a configuration
change. HSTS takes effect on public HTTPS responses. Configure the public HTTP-to-HTTPS redirect
and edge TLS in Cloudflare, and retain HTTPS between Cloudflare and the origin.

## Deployment

These steps update an existing installation. Build both projects at version 2.0.0.
Run each command separately and stop on any error. The local examples work with OpenSSH from
PowerShell or Bash. Use your deployment account for the example host and run the server commands
with the permissions needed to manage the service and files.

When upgrading from `/api`, remove or replace any old `API_BASE_URL` override before building.
Stage the [Nginx site](#copy-the-nginx-site) and save the current Cloudflare cache rules. Ensure
the cache bypass covers `/api/v2/*` before the switch.

### Validate Nginx

The [site installation steps](#copy-the-nginx-site) include this check. After any subsequent
edit, run it on the server from `/etc/nginx/conf.d` and verify both the origin and public responses.

```bash
nginx -t && systemctl reload nginx
```

A normal static build or API update requires no Nginx reload. Before staging, ensure that
`api.next`, `ui.next`, `api.previous` and `ui.previous` below are free names. If a previous
deployment left one behind, inspect it and archive it outside the site before continuing.

### Deploy the API

From the local `snap-copy-api` checkout, install locked dependencies and stage the compiled app
and package files. The Nest CLI's `npm run deploy` command targets Mau and is separate from this
Droplet workflow.

```bash
npm ci
npm run build
ssh root@ssh.snapcopy.cc 'mkdir /opt/snapcopy/api.next'
scp -r dist package.json package-lock.json root@ssh.snapcopy.cc:/opt/snapcopy/api.next/
```

On the server, install production dependencies for the target platform so Sharp gets its native
packages. Confirm that the service account can read the build and execute the configured FFmpeg
binary if video previews are enabled. Skip the final command if you disabled video previews.

```bash
cd /opt/snapcopy/api.next
npm ci --omit=dev
test -f dist/main.js
/usr/bin/ffmpeg -version
```

Leave `/opt/snapcopy/api/.env`, uploads and service settings in place. Stage the web app before
stopping the API for a coordinated upgrade.

### Deploy the web app

From the local `snap-copy-web` checkout, confirm the [build setting](#web-build) and run the
production build. Its postbuild step validates the CSP placeholders. Stage the complete browser
directory, including `.well-known`, the privacy page, worker, bundles and source maps. Copying the
directory by name preserves hidden files. A shell wildcard such as `browser/*` can omit them.

```bash
npm ci
npm run build
scp -r dist/snap-copy-web/browser root@ssh.snapcopy.cc:/var/www/snapcopy/ui.next
```

On the server, confirm the files are directly inside the staging directory. Check that Nginx can
read the files and traverse the directories, including under the host's SELinux policy.

```bash
cd /var/www/snapcopy/ui.next
test -f index.html && test -f index.csr.html && test -f privacy-policy/index.html
test -f .well-known/security.txt && test -f .well-known/assetlinks.json && test -f .well-known/ard.json
```

### Switch builds

Schedule a brief maintenance window. Confirm the backups, storage paths, permissions and
[compatibility requirements](#production-layout) first. The following server commands assume
ordinary directories on the same filesystem as their respective staging directories and a
previous API installation with all four listed artifacts.

On the server, save the previous API build and dependencies, then switch to the staged files.
The API is unavailable between the stop and start. If any move fails, inspect the partial move
and restore the previous set before starting the service.

```bash
cd /opt/snapcopy &&
  mkdir api.previous &&
  systemctl stop snapcopy-api &&
  mv api/dist api/package.json api/package-lock.json api/node_modules api.previous/ &&
  mv api.next/dist api.next/package.json api.next/package-lock.json api.next/node_modules api/ &&
  systemctl start snapcopy-api &&
  systemctl status snapcopy-api --no-pager
```

After confirming the API started, switch the site directories on the server. Keep both
`.previous` directories until verification is complete.

```bash
cd /var/www/snapcopy && mv -T ui ui.previous && mv -T ui.next ui
```

During the same maintenance window, [install, validate and reload the staged Nginx site](#copy-the-nginx-site).
Keep the site in maintenance until the direct API and public `/api/v2` checks pass in both
sharing modes. If validation fails, restore the matching builds and proxy settings together.

## Verify and roll back

### API and transfer access

On the server, check startup and send read-only requests for an unused UUID. Both status
checks should return `404`. A missing transfer is expected. A connection error or `502`
requires investigation. For a positive test, repeat with an active test transfer in its own
mode and check for `204`, `Date`, `Transfer-Expires-At` and `Cache-Control: no-store`.

```bash
systemctl status snapcopy-api --no-pager
journalctl -u snapcopy-api -n 50 --no-pager
id=$(cat /proc/sys/kernel/random/uuid)
curl --silent --show-error --head --max-time 10 "http://127.0.0.1:3000/transfer/$id"
curl --silent --show-error --head --max-time 10 "http://127.0.0.1:3000/secure/transfer/$id"
```

Use disposable test data and separate sender and recipient browser sessions.

1. Upload two files at different times in each sharing mode. Check the previews and download
   both. In Secure Share, unlock with the separate key, relock, then unlock again. Check a mobile
   device for memory use and timing.
2. In both modes, upload a file over the configured file limit. In the browser's Network panel,
   confirm the upload POST returns `413` and the app reports the rejection without retrying.
   Check `HEAD /api/v2/transfer/:uuid` and
   `HEAD /api/v2/secure/transfer/:uuid` for active test transfers. Verify the same status and headers
   through Cloudflare. Repeating a check must leave the transfer deadline unchanged.
3. Check that a later successful sender upload extends transfer access without moving the first
   file's expiration. Confirm recipient reads and rejected requests never extend access.
4. Delete a test file as the sender. Check that expired files are unavailable even before cleanup
   and that expired transfers return `404`. Keep real links, keys and tokens out of diagnostics.

### Public site

Run the following Bash checks from the local `snap-copy-web` checkout containing the deployed
browser build.

```bash
for path in / /index.html /index.csr.html /privacy-policy /privacy-policy/ /privacy-policy/index.html /download/deployment-check /social-preview.jpg /api/v2/deployment-check; do
  curl --silent --show-error --max-time 30 --dump-header - --output /dev/null "https://snapcopy.cc$path"
done
```

The first seven paths should return HTTP 200 with HTML and `Cache-Control: no-cache`. The preview
should return HTTP 200 as `image/jpeg` with `Cache-Control: no-cache`, and the API check should return
HTTP 404. Check that all six security headers are present, including on the API error. The sample
download URL checks the client shell, so you don't need an existing file group.

Check the origin directly with both `Accept-Encoding: gzip` and `Accept-Encoding: identity`.
HTML and hashed JavaScript/CSS responses over 1 KiB should return `Content-Encoding: gzip` for the
gzip request and no content encoding for identity. Both should include `Vary: Accept-Encoding`.
Decompress the responses before comparing them. Asset bytes must match, and HTML should differ
only in its per-response nonce. Confirm the nonce matches the CSP header in each response and that
the existing cache and security headers remain present. A Cloudflare cache hit does not test
origin compression. Public responses may use gzip, Brotli, or Zstandard.

#### Asset caching and nonces

```bash
browser_dir=dist/snap-copy-web/browser
for asset in "$browser_dir"/*.js "$browser_dir"/*.css "$browser_dir"/media/*; do
  asset_path=${asset#"$browser_dir"/}
  curl --fail --silent --show-error --max-time 30 --dump-header - --output /dev/null \
    "https://snapcopy.cc/$asset_path"
done

for path in /favicon.ico /icon.png /icon.svg /snap-scrape.svg /social-preview.jpg /missing-00000000.js /media/missing-00000000.woff2; do
  curl --silent --show-error --max-time 30 --dump-header - --output /dev/null "https://snapcopy.cc$path"
done
```

Each generated JavaScript, CSS, and media asset should return HTTP 200 with its correct MIME type,
`Cache-Control: max-age=31536000`, and all six security headers. The five fixed-name images should
return HTTP 200 with `Cache-Control: no-cache`. The two missing assets should return HTTP 404 with
the security headers, without a long cache lifetime or the Angular client shell. Check a mixed-case
chunk name as well as the main bundle. Repeat an image request with its ETag in `If-None-Match`.
An unchanged image may return HTTP 304 and must keep its revalidation policy.

Compare origin responses with the public responses before and after purging the affected URLs in
Cloudflare. A fresh query-string URL can help diagnose a stale edge copy, but verify the canonical
URL before declaring the rollout complete. With browser caching enabled in DevTools, visit the
homepage twice and confirm that hashed assets come from memory or disk cache on the second visit.
Rerun Lighthouse after the purge and confirm first-party hashed assets no longer appear under **Use efficient cache lifetimes**. Inspect any remaining provider-controlled resources separately.

Fetch each HTML path twice and confirm the `script-src` nonce changes between responses. HTML
should have no ETag and should remain uncached at Cloudflare (`DYNAMIC` or `BYPASS`).
Check that every `__SNAP_COPY_CSP_NONCE__` placeholder is gone. The root's
`ngCspNonce` and every executable inline script's nonce should match that response's CSP header.
Check compressed responses with `curl --compressed` as well as uncompressed responses.
Repeat an HTML request with its previous `Last-Modified` value in `If-Modified-Since`. It should
return HTTP 200 with a fresh nonce and body.

In a fresh browser session, check the homepage, privacy policy, and direct download URLs for
injected scripts and CSP violations. From each entry point, switch modes and select Home.
Verify that the document stays loaded, no third-party scripts run, and a secure upload succeeds.
The privacy policy's raw HTML should include its title, policy sections, and canonical URL even
before JavaScript runs. Opening and closing the Privacy Policy dialog on this page should preserve
the page and URL.

#### Public metadata and Android App Links

Check each response without following redirects. Compare each body to the corresponding file
under the web app's `public/` directory. Expect HTTP 200, `Cache-Control: no-cache` and all six
security headers. Authentication prompts, HTML challenge pages and redirects break discovery.

```bash
for path in /.well-known/security.txt /robots.txt /sitemap.xml /llms.txt /.well-known/ard.json /.well-known/assetlinks.json; do
  curl --fail --silent --show-error --max-time 30 --include "https://snapcopy.cc$path"
done
```

| URL                            | Content type       | What to verify                                                                                                                      |
|--------------------------------|--------------------|-------------------------------------------------------------------------------------------------------------------------------------|
| `/.well-known/security.txt`    | UTF-8 plain text   | `mailto:support@snapcopy.cc`, English, the public canonical URL and a future expiry                                                 |
| `/robots.txt`                  | UTF-8 plain text   | Public sitemap URL                                                                                                                  |
| `/sitemap.xml`                 | `application/xml`  | Homepage URL                                                                                                                        |
| `/llms.txt`                    | UTF-8 plain text   | Starts with `# Snap Copy` and passes the [Lighthouse audit](https://developer.chrome.com/docs/lighthouse/agentic-browsing/llms-txt) |
| `/.well-known/ard.json`        | `application/json` | Entry for `https://snapcopy.cc/` and a matching `rel="ard"` link in each HTML entry point                                           |
| `/.well-known/assetlinks.json` | `application/json` | Android package, relation and signing certificate fingerprint                                                                       |

In staging, repeat each request without `--fail` while its file is absent. Expect HTTP 404
without the Angular shell. Restore each file and check again. With a current ETag, an unchanged
manifest can return HTTP 304 to a conditional request. If Cloudflare serves stale data, purge
the exact URL and verify it again.

On Android 12 or newer, install a build signed with the certificate listed in the association and
request verification with Android Debug Bridge.

```bash
adb shell pm verify-app-links --re-verify cc.snapcopy.app

adb shell pm get-app-links cc.snapcopy.app
```

Allow time for the device to fetch the association, then repeat `get-app-links` and confirm that
`snapcopy.cc` reports `verified`. With **Open supported links** enabled, scan a new download QR
code with the app closed, then scan another with the app open. Both should open the corresponding
transfer in Snap Copy. On a device without the app, confirm that the QR link opens the browser
download page. See [Android's App Links verification guide](https://developer.android.com/training/app-links/verify-applinks).

#### Source maps and browser checks

```bash
for map_path in dist/snap-copy-web/browser/*.js.map; do
  curl --fail --silent --show-error --max-time 30 --dump-header - --output /dev/null \
    "https://snapcopy.cc/${map_path##*/}"
done

curl --silent --show-error --max-time 30 --dump-header - --output /dev/null \
  https://snapcopy.cc/nonexistent-source-map.js.map
```

Each generated map should return HTTP 200, `Content-Type: application/json`, and the same six
security headers. The nonexistent map should return HTTP 404 without the Angular client shell.
In Chrome DevTools, confirm that the main bundle and lazy-loaded chunks load their maps and show
the original source text. Run a fresh Lighthouse audit and check that it reports no missing maps
or missing `sourcesContent` entries for these bundles.

Check that the homepage renders before JavaScript runs and that a direct download URL starts with
the client shell. Use test data to check hydration, dialogs, QR sharing, previews, uploads,
downloads, and support. Look for CSP or hydration errors in the console. With application JavaScript
delayed, click a prerendered control and confirm it takes effect once after hydration. Confirm the
full stylesheet activates, dialogs still work, and the page keeps its initial appearance. A cold
Lighthouse run should no longer show requests for the former `inline-*.js` startup files.

### Roll back

1. If either release fails verification, keep the site in maintenance and stop `snapcopy-api`.
   Move the failed build artifacts into a separate directory for investigation. Restore the
   previous `dist`, `package.json`, `package-lock.json` and `node_modules` together from
   `/opt/snapcopy/api.previous/`. Preserve both upload roots and the server's `.env`.
2. Move the failed site aside and restore the entire `/var/www/snapcopy/ui.previous` directory
   as `/var/www/snapcopy/ui`. Restore the matching service settings if they changed.
3. Restore any changed Cloudflare cache rules and [restore the previous Nginx site](#copy-the-nginx-site)
   if it changed. Start `snapcopy-api` and purge affected Cloudflare URLs. Rerun the API, browser
   and public header checks for both modes with the restored build's API prefix. Existing browser
   cache lifetimes still apply, so keep using a new hashed filename whenever an asset changes.

## Local checks

With Node.js 22 or newer, run the following from the `snap-copy-ops` checkout. The tests inspect
the linked configuration files and this guide without contacting the site. Validate the actual Nginx
installation and certificate paths on the target host with `nginx -t` before reloading.

```bash
node --test scripts/config.spec.mjs
git diff --check
```

See the [changelog](CHANGES.md) and [contributor instructions](AGENTS.md) for maintenance details.

## Privacy Policy

The [Privacy Policy](PRIVACY.md) covers repository activity, diagnostics and contact information.

## License

Snap Copy Ops is licensed under the [MIT License](LICENSE).

Copyright (c) 2026 Ricardo Saracino.
