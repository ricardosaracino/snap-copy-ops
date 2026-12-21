# Snap Copy Ops

[Web build](#web-build) · [API environment](#api-environment) · [Rocky Linux 9](#rocky-linux-9) ·
[Nginx](#nginx-reference-configuration) · [Deployment](#deployment) ·
[Verification and rollback](#verify-and-roll-back) · [Privacy Policy](#privacy-policy) · [License](#license)

This guide covers the production deployment of [Snap Copy](https://snapcopy.cc/).
The [web app](https://github.com/ricardosaracino/snap-copy-web) and
[API](https://github.com/ricardosaracino/snap-copy-api) repositories contain the application code,
local setup instructions and example environment files. Build each component in its own checkout.
This repository contains documentation and local checks. Pushing a change here does not deploy it.

## Production layout

Cloudflare sends HTTPS requests to Nginx on the Rocky Linux 9 Droplet. Nginx serves the Angular
build and sends requests under `/api/` to the NestJS service on the same host.

| Component             | Production setting                |
| --------------------- | --------------------------------- |
| Public site           | `https://snapcopy.cc`             |
| SSH host              | `ssh.snapcopy.cc`                 |
| Nginx site            | `/etc/nginx/conf.d/snapcopy.conf` |
| Static site           | `/var/www/snapcopy/ui`            |
| API upstream          | `http://127.0.0.1:3000`           |
| systemd unit          | `snapcopy-api`                    |
| API working directory | `/opt/snapcopy/api`               |
| API settings          | `/opt/snapcopy/api/.env`          |

**Check compatibility before upgrading.** This guide covers Standard Share and Secure Share v2.
Use matching web and API builds. Before switching from an older transfer format, stop accepting
new transfers and let active ones expire. The API does not migrate earlier encrypted manifests or
object directories. Older Standard transfers without a valid `access.json` return `404`, preview
paths have changed and non-UUID links no longer work.

## Web build

Set the following value in `snap-copy-web/.env` or the build shell. It is the default for both
sharing modes. Shell values take precedence. Rebuild the app after changing it.

```dotenv
API_BASE_URL=/api
```

Standard Share uses `/api` and Secure Share adds `/secure`. Nginx removes the `/api` prefix
before forwarding either route. This setting goes into public JavaScript. Keep token values,
mail settings, file limits and retention settings on the server.

### CORS and transfer headers

The same-origin configuration needs no CORS changes. The API exposes
`Access-Control-Expose-Headers: Transfer-Expires-At, Date` on active transfer responses.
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

Edit `/opt/snapcopy/api/.env` on the server. Restrict read access to the service account and
administrators. Environment variables supplied by the service take precedence over the file.
Restart the service after changes. The following example uses the default limits and dedicated
storage paths. Preserve existing storage paths on upgrades.

```dotenv
PORT=3000
UPLOAD_DIR=/var/lib/snapcopy/uploads
SECURE_UPLOAD_DIR=/var/lib/snapcopy/secure-uploads
WEB_ROOT=/var/www/snapcopy/ui
UPLOAD_RETENTION_MINUTES=60
MAX_FILE_BYTES=100000000
MAX_FILES_PER_TRANSFER=1000
MAX_TRANSFER_BYTES=1073741824
MAX_STORAGE_BYTES=10737418240
MAX_CONCURRENT_UPLOADS=16
MAX_ACTIVE_TRANSFERS=10000
FFMPEG_PATH=/usr/bin/ffmpeg
MAILTRAP_API_TOKEN=your-mailtrap-api-token
MAIL_FROM=support@snapcopy.cc
MAIL_TO=support@snapcopy.cc
MAIL_SUBJECT=Snap Copy support request
```

- Replace the placeholder on the server with a Mailtrap Email Sending API token. Use a verified
  sending domain and a working support mailbox. Keep the real environment file out of Git and
  build artifacts.
- Give the service account access to both storage directories. Use owner-only permissions
  (`0700`) and keep the directories separate, outside the public web root and build directories,
  with no symlinks in their paths. Set `WEB_ROOT` to the actual static directory.
- Reserve space for metadata, temporary files, deployments and other applications. Both modes
  share the storage and concurrency limits. When upgrading from `SECURE_STORAGE_BYTES`, review
  the combined budget and switch to `MAX_STORAGE_BYTES`.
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
| --------------------------- | ----------------------------------------------------------------------------------------------- |
| Install DNF plugins         | `sudo dnf install -y dnf-plugins-core`                                                          |
| Enable CRB                  | `sudo dnf config-manager --set-enabled crb`                                                     |
| Enable EPEL                 | `sudo dnf install -y epel-release`                                                              |
| Enable RPM Fusion Free      | `sudo dnf install -y https://mirrors.rpmfusion.org/free/el/rpmfusion-free-release-9.noarch.rpm` |
| Install FFmpeg              | `sudo dnf install -y ffmpeg`                                                                    |
| Confirm executable location | `command -v ffmpeg`                                                                             |
| Verify installation         | `/usr/bin/ffmpeg -version`                                                                      |

Set the absolute path printed by `command -v ffmpeg` in `/opt/snapcopy/api/.env`.

```dotenv
FFMPEG_PATH=/usr/bin/ffmpeg
```

Verify that the service account can execute FFmpeg. If the binary is missing, the API logs a
warning once per process and accepts video uploads with both thumbnail URLs set to `null`.
Images and GIFs continue to use Sharp. Video support depends on the installed FFmpeg build.

## Nginx reference configuration

Use this site file inside the `http` block of `/etc/nginx/nginx.conf`. Keep the global
`mime.types` include, the origin certificate and private key on the server, and any existing
default-server rejection blocks. Check `nginx -V` for the HTTP substitution and gzip static
modules. Enable Cloudflare's public HTTPS redirect and keep TLS between Cloudflare and the
origin.

Before editing `/etc/nginx/conf.d/snapcopy.conf`, save a copy outside the `conf.d/*.conf`
include pattern. Apply the [validation and reload steps](#validate-nginx) before switching to
a build that uses CSP nonces. Exclude all HTML entry points from third-party script injection,
analytics and session recording. A visitor can switch to Secure Share without loading another
document.

```nginx
# Only the crypto worker needs WebAssembly compilation.
map $request_uri $snap_script_source {
  default "";
  ~^/worker-[A-Za-z0-9_-]+\.js(?:\?|$) "'wasm-unsafe-eval'";
}

server {
  listen 443 ssl;
  server_name snapcopy.cc;

  root /var/www/snapcopy/ui;
  index index.html;

  client_max_body_size 1m;

  gzip_comp_level 6;
  gzip_min_length 1024;
  gzip_proxied any;
  gzip_vary on;
  gzip_types application/javascript text/javascript text/css;

  access_log /var/log/nginx/snapcopy-access.log;
  error_log /var/log/nginx/snapcopy-error.log;

  ssl_protocols TLSv1.2 TLSv1.3;
  ssl_certificate /etc/nginx/ssl/snapcopy-origin.pem;
  ssl_certificate_key /etc/nginx/ssl/snapcopy-origin.key;

  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
  add_header X-Content-Type-Options "nosniff" always;
  add_header X-Frame-Options "DENY" always;
  add_header Referrer-Policy "no-referrer" always;
  add_header Cross-Origin-Resource-Policy "same-origin" always;
  add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'nonce-$request_id' $snap_script_source; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';" always;

  location / {
    try_files $uri $uri/ /index.csr.html;
  }

  location = /index.html {
    gzip on;
    expires -1;
    etag off;
    if_modified_since off;
    sub_filter_once off;
    sub_filter '__SNAP_COPY_CSP_NONCE__' $request_id;
    gzip_static off;
    try_files $uri =404;
  }

  location = /index.csr.html {
    gzip on;
    expires -1;
    etag off;
    if_modified_since off;
    sub_filter_once off;
    sub_filter '__SNAP_COPY_CSP_NONCE__' $request_id;
    gzip_static off;
    try_files $uri =404;
  }

  location ~ ^/privacy-policy(?:/index\.html|/)?$ {
    gzip on;
    expires -1;
    etag off;
    if_modified_since off;
    sub_filter_once off;
    sub_filter '__SNAP_COPY_CSP_NONCE__' $request_id;
    gzip_static off;
    try_files /privacy-policy/index.html =404;
  }

  location = /.well-known/security.txt {
    default_type text/plain;
    charset utf-8;
    expires -1;
    try_files $uri =404;
  }

  location = /robots.txt {
    default_type text/plain;
    charset utf-8;
    expires -1;
    try_files $uri =404;
  }

  location = /sitemap.xml {
    types { }
    default_type application/xml;
    expires -1;
    try_files $uri =404;
  }

  location = /llms.txt {
    default_type text/plain;
    charset utf-8;
    expires -1;
    try_files $uri =404;
  }

  location = /.well-known/ard.json {
    default_type application/json;
    expires -1;
    try_files $uri =404;
  }

  location = /.well-known/assetlinks.json {
    types { }
    default_type application/json;
    expires -1;
    try_files $uri =404;
  }

  location ~ "^/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|css)$" {
    gzip on;
    expires 1y;
    try_files $uri =404;
  }

  location ~ "^/media/[^/]+-[A-Za-z0-9_-]{8}\.(?:woff2?|ttf|otf|eot|svg|png|jpe?g|gif|webp|avif)$" {
    expires 1y;
    try_files $uri =404;
  }

  location ~ ^/(?:favicon\.ico|icon\.(?:png|svg)|snap-scrape\.svg|social-preview\.jpg)$ {
    expires -1;
    try_files $uri =404;
  }

  location ~ ^/[^/]+\.js\.map$ {
    types { }
    default_type application/json;
    try_files $uri =404;
  }

  location ^~ /api/ {
    access_log off;
    proxy_cache off;
    proxy_intercept_errors off;

    # Forward the API clock and transfer deadline, including on HEAD responses.
    proxy_pass_header Date;
    proxy_pass_header Transfer-Expires-At;

    proxy_pass http://127.0.0.1:3000/;
    proxy_http_version 1.1;

    proxy_set_header Host $host;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;

    proxy_request_buffering off;
    proxy_buffering off;

    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    # Allow multipart framing and the optional encrypted preview on upload requests.
    location ~ ^/api/(?:secure/)?upload/[^/]+/?$ {
      client_max_body_size 102m;
      rewrite ^/api/(.*)$ /$1 break;
      proxy_pass http://127.0.0.1:3000;
    }
  }
}
```

The homepage and privacy policy serve their prerendered HTML, and direct download URLs get the client
shell. Both proxy paths strip `/api/` before forwarding requests to the API. Nginx streams
uploads and downloads, forwards the `Authorization` header and preserves API errors
and cache headers. Allow `HEAD` through the proxy and CDN so status checks reach the API.
Keep `Date` and `Transfer-Expires-At` on responses for active transfers. Whole-transfer
deletion at `DELETE /api/transfer/:uuid` and `DELETE /api/secure/transfer/:uuid` leaves no
deadline. Keep Cloudflare caching disabled for `/api/*` and configure
the origin to accept client IPs only from trusted proxies before forwarding `$remote_addr`.

The 102 MiB request limit applies to `/api/upload/:uuid` and `/api/secure/upload/:uuid`.
It covers the default 100,000,000-byte file, Secure encryption overhead, an optional encrypted
preview and multipart framing. Other paths allow 1 MiB. If you increase `MAX_FILE_BYTES`,
adjust the upload limit here and at every upstream proxy. See the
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

These steps update an existing installation. Build both projects from compatible revisions.
Run each command separately and stop on any error. The local examples work with OpenSSH from
PowerShell or Bash. Use your deployment account for the example host and run the server commands
with the permissions needed to manage the service and files.

### Validate Nginx

On the server, check the site configuration before first use and after every edit. When the
syntax check succeeds, reload Nginx and verify both the origin and public responses.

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
2. In the browser's Network panel check `HEAD /api/transfer/:uuid` and
   `HEAD /api/secure/transfer/:uuid` for active test transfers. Verify the same status and headers
   through Cloudflare. Repeating a check must leave the transfer deadline unchanged.
3. Check that a later successful sender upload extends transfer access without moving the first
   file's expiration. Confirm recipient reads and rejected requests never extend access.
4. Delete a test file as the sender. Check that expired files are unavailable even before cleanup
   and that expired transfers return `404`. Keep real links, keys and tokens out of diagnostics.

### Public site

Run the following Bash checks from the local `snap-copy-web` checkout containing the deployed
browser build.

```bash
for path in / /index.html /index.csr.html /privacy-policy /privacy-policy/ /privacy-policy/index.html /download/deployment-check /social-preview.jpg /api/deployment-check; do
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
Rerun Lighthouse after the purge and confirm first-party hashed assets no longer appear under
**Use efficient cache lifetimes**. Inspect any remaining provider-controlled resources separately.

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
| ------------------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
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
   as `/var/www/snapcopy/ui`. Restore the matching service settings if they changed. Start
   `snapcopy-api` and rerun the API and browser checks.
3. If Nginx changed, restore its saved configuration and run
   `nginx -t && systemctl reload nginx`. Purge affected Cloudflare URLs and confirm the public
   headers. Existing browser cache lifetimes still apply, so keep using a new hashed filename
   whenever an asset changes.

## Local checks

With Node.js 22 or newer, run the following from the `snap-copy-ops` checkout. The tests inspect
the examples and links in this guide without contacting the site. Validate the actual Nginx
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
