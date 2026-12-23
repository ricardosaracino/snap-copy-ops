# Snap Copy Ops

[Cloudflare](#cloudflare) · [DigitalOcean](#digitalocean-droplet) ·
[Mailtrap and Proton Mail](#mailtrap-and-proton-mail) · [Lighthouse](#lighthouse-and-search-console) ·
[Web build](#web-build) · [API environment](#api-environment) · [Rocky Linux 9](#rocky-linux-9) ·
[Nginx](#nginx-reference-configuration) · [Deployment](#deployment) ·
[Verification and rollback](#verify-and-roll-back) · [Privacy Policy](#privacy-policy) · [License](#license)

This guide covers the [2.0.0](VERSION) production configuration for [Snap Copy](https://snapcopy.cc/)
and the 2.0.1 web and API builds.
The [web app](https://github.com/ricardosaracino/snap-copy-web) and
[API](https://github.com/ricardosaracino/snap-copy-api) repositories contain the application code,
local setup instructions and example environment files. Build each component in its own checkout.
This repository contains the production configuration, deployment guide and local checks.
Pushing a change here does not deploy it.

## Production layout

Cloudflare sends HTTPS requests to Nginx on a DigitalOcean Droplet running Rocky Linux 9.
Nginx serves the Angular build and sends requests under `/api/v2/` to NestJS on the same host.
The API stores transfers on disk and sends Support messages through Mailtrap.
Check the provider dashboards for active DNS, firewall and mail settings before changing them.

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

**Upgrading from 2.0.0 to 2.0.1.** Keep the existing `/api/v2` proxy, storage roots and API
environment. This update adds [public transfer settings](#public-transfer-settings), upload error
codes and per-file metadata in upload responses. Uploads and listings now identify files by
`slug` in both modes. Existing file URLs and stored names stay valid. Confirm that client builds
read `slug` before rollout. Switch the API and web app during the same maintenance window.
The new web build also needs the file's `expiresAt` from the upload response to enable sharing.

**Upgrading from before 2.0.0.** Stop accepting new transfers and let active ones expire before
switching formats. The API does not migrate earlier encrypted manifests or object directories.
Older Standard transfers without a valid `access.json` return `404`, preview paths have changed
and non-UUID links no longer work.

## Cloudflare

### DNS and HTTPS

- Proxy `snapcopy.cc` and `www.snapcopy.cc` through Cloudflare. Keep the direct SSH and SCP host
  `ssh.snapcopy.cc` **DNS only**. It exposes the origin address, so restrict access at the
  [Droplet firewall](#digitalocean-droplet). See Cloudflare's [proxy status](https://developers.cloudflare.com/dns/proxy-status/)
  and [supported ports](https://developers.cloudflare.com/fundamentals/reference/network-ports/).
- Redirect [HTTP to HTTPS](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/)
  and [`www` to the apex domain](https://developers.cloudflare.com/rules/url-forwarding/examples/redirect-www-to-root/)
  at the edge. Preserve the path and query so links still open the right page. The
  [Nginx site](config/snapcopy.conf) listens on port 443 for `snapcopy.cc`.
  [Check both redirects](#public-site) after a rule change.
- Use [Full (strict)](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/)
  with a valid origin certificate covering `snapcopy.cc`. Check the origin and edge certificates
  separately. If Nginx uses [Cloudflare Origin CA](https://developers.cloudflare.com/ssl/origin-configuration/origin-ca/),
  browsers may reject a direct connection. Leave the web proxy enabled during origin checks.

### Cache rules and HTML

Set [Browser Cache TTL](https://developers.cloudflare.com/cache/how-to/edge-browser-cache-ttl/)
to **Respect Existing Headers**. Check the effective [Cache Rules](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/)
for each group, including any broader rule that could override the origin.

| Request                                                                         | Expected behavior                                                                                        |
|---------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------|
| All HTML, including both download routes                                        | Bypass edge caching. Each response needs a fresh [CSP nonce](#csp-compatibility) in the header and body. |
| `/api/v2/*`, including settings and mail                                        | Bypass edge caching. Preserve transfer headers, status codes and JSON errors.                            |
| Hashed JavaScript, CSS and media                                                | Allow caching. Keep the [one-year browser lifetime](#static-asset-caching) from Nginx.                   |
| Fixed-name images and [public metadata](#public-metadata-and-android-app-links) | Keep `no-cache` so browsers revalidate. Serve the metadata directly without a challenge page.            |

For HTML and the public settings request, look for `DYNAMIC` or `BYPASS` in
[`CF-Cache-Status`](https://developers.cloudflare.com/cache/concepts/cache-responses/).
A first `MISS` can still populate the cache. Repeat the same URL and investigate any `HIT`.
After fixing a stale asset or header, [purge the affected URLs](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-single-file/)
and repeat the [cache and nonce checks](#asset-caching-and-nonces). A purge leaves browser
caches intact.

Keep all app HTML free of injected scripts. A visitor can open Secure Share from the homepage
or privacy policy without loading another document. If the public HTML contains extra scripts,
check [Web Analytics](https://developers.cloudflare.com/web-analytics/get-started/) for an automatic
beacon, [JavaScript Detections](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/)
for challenge scripts, [Rocket Loader](https://developers.cloudflare.com/speed/optimization/content/rocket-loader/)
for rewritten scripts and [Email Address Obfuscation](https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/)
for changes to the support link. Exclude app pages from those transformations. Keep the
same-origin script policy and edge protections that leave the HTML intact.

Save the previous rules before editing. A rule change needs no API restart, but a bad
redirect or cached HTML can affect both modes immediately. If the [public checks](#public-site)
fail, restore the changed rules, purge stale copies and retest [both modes](#api-and-transfer-access).

## Web build

Set the following value in `snap-copy-web/.env` or the build shell. It is the default for both
sharing modes. Shell values take precedence. An empty value sends requests to the site root,
so remove any blank override before building. Rebuild the app after changing the value.

```dotenv
API_BASE_URL=/api/v2
```

Standard Share uses `/api/v2`, Secure Share uses `/api/v2/secure` and support requests use
`/api/v2/mail`. Nginx removes the `/api/v2` prefix before forwarding requests. Share links
still open the web app at `/download/:uuid` or `/secure/download/:uuid`. The API base URL goes
into public JavaScript. Keep credentials and mail settings on the server. Configure transfer
limits and retention in the API environment only.

### CORS and transfer headers

The same-origin configuration needs no CORS changes. Keep the API's `Date` and
`Transfer-Expires-At` headers intact on active transfers, including on `HEAD` responses.
The browser uses them to check transfer access. It reads each file's own `expiresAt` separately.
Preserve `Content-Length` for download progress and `Content-Disposition` for Standard filenames.

If you use a separate origin, build with its full API URL and allow it in the document CSP's
`connect-src`. Configure the API or reverse proxy to allow the specific web origin, handle
`OPTIONS` preflights, allow `GET`, `HEAD`, `POST`, `PUT` and `DELETE`, and accept the request
headers the app uses, including `Authorization` and `Content-Type`. Expose `Content-Disposition`
alongside `Transfer-Expires-At` and `Date`. Exposing headers alone does not grant cross-origin access.

## API environment

Run one `node dist/main.js` process with `WorkingDirectory=/opt/snapcopy/api` and
`NODE_ENV=production` in the `snapcopy-api` systemd unit. Both storage roots share in-memory
limits, transfer locks and a cleanup job. Stop the old process before starting its replacement.
Check the Node.js requirements for the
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

Check the [public settings](#verify-public-settings) and run the
[API and transfer checks](#api-and-transfer-access) for Standard and Secure Share.
If mail settings changed, [verify support email](#verify-support-email) too.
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

Replace the placeholder in the server's `.env` before starting the API. Check the
[sending domain and support mailbox](#mailtrap-and-proton-mail).

### API settings

- Give the service account access to both storage directories. Use owner-only permissions
  (`0700`) and keep the directories separate, outside the public web root and build directories,
  with no symlinks in their paths. Set `WEB_ROOT` to the actual static directory. Preserve file
  modification times when moving uploads because they determine file expiry.
- Reserve space for metadata, temporary files, deployments and other applications. Both modes
  share the storage and concurrency limits. Before upgrading, move any custom budget from
  `SECURE_STORAGE_BYTES` to `MAX_STORAGE_BYTES`. The API ignores the old variable and defaults
  to 10 GiB across both modes.
- Set retention in whole minutes. It determines each file's lifetime from upload completion
  and the initial sender deadline. Successful sender operations can renew access for an hour
  or the configured period if longer, without extending earlier files. Failed requests,
  recipient activity and status checks do not renew access. Expired files become unavailable
  before periodic cleanup removes them.
  If you change the production retention period, review the one-hour wording in the web app,
  privacy policy, metadata and `llms.txt`.
- If you change `PORT`, update both upstream URLs and the verification commands. When increasing
  `MAX_FILE_BYTES`, check the body limit at each proxy, including the CDN.

See the [API configuration table](https://github.com/ricardosaracino/snap-copy-api#configuration)
for defaults and validation rules.

### Public transfer settings

The API is the source of truth for both sharing modes. Nginx forwards
`GET /api/v2/environment` to `GET /environment` using the existing proxy. The request has no
body and needs no credentials. Expect HTTP 200, `Cache-Control: no-store` and a JSON object
containing exactly these four positive integers.

| JSON field               | API setting                | Template value | Meaning                                      |
|--------------------------|----------------------------|---------------:|----------------------------------------------|
| `maxFileBytes`           | `MAX_FILE_BYTES`           |      100000000 | Original file bytes before encryption        |
| `maxFilesPerTransfer`    | `MAX_FILES_PER_TRANSFER`   |           1000 | Number of originals in one transfer          |
| `maxTransferBytes`       | `MAX_TRANSFER_BYTES`       |     1073741824 | Stored bytes including previews and manifest |
| `uploadRetentionMinutes` | `UPLOAD_RETENTION_MINUTES` |             60 | File lifetime from upload completion         |

Keep paths, credentials, storage usage and server capacity out of the response. After changing
settings, restart the API and [verify the public values](#verify-public-settings). Open a fresh
web page to pick up the changes. The browser requests settings once per page load, including on
direct download links. It keeps them across route changes and starts uploads without waiting.
The request times out after five seconds. Prerendering makes no settings request.

With valid settings the browser can skip an original over the file limit or a file that cannot
fit in a transfer by itself. Secure Share includes encryption overhead in the transfer size check.
If settings are unavailable or invalid when a file reaches the front of the queue, the browser
sends it to the API. The API checks every request against the active limits and available storage.
File and transfer deadlines still come from `expiresAt` and `Transfer-Expires-At`.

## Mailtrap and Proton Mail

The **Support** dialog sends one `POST /api/v2/mail` request in either sharing mode. Nginx
forwards it to `POST /mail`. The API calls [Mailtrap's transactional API](https://docs.mailtrap.io/email-live-sending/setup/api-integration)
over HTTPS. Direct email to <support@snapcopy.cc> skips the web app, API and Mailtrap.
Check both paths in Proton Mail, especially after DNS changes.

| [API setting](config/.env.example)  | Purpose                                                                                                    |
|-------------------------------------|------------------------------------------------------------------------------------------------------------|
| `MAILTRAP_API_TOKEN`                | Server-only token with sending access to the verified domain. Use live sending credentials for production. |
| `MAIL_FROM`                         | Verified sender. The template uses `support@snapcopy.cc`.                                                  |
| `MAIL_TO`                           | Destination inbox. The template also uses `support@snapcopy.cc`.                                           |
| `MAIL_SUBJECT`                      | Fixed subject line, `Snap Copy support request` by default.                                                |

The visitor's address becomes `Reply-To`. The submitted subject and address appear in the
message body. File expiry does not delete support email. The API needs no Proton password
or SMTP credentials. Startup validates the settings locally. [Verify delivery](#verify-support-email)
after changing the token or domain.

### Mail DNS in Cloudflare

Before editing DNS, save the affected records privately. Use the record names and values
from each provider's domain settings. Keep verification and DKIM CNAMEs **DNS only**.

- **Receiving mail.** Confirm how `support@snapcopy.cc` reaches Proton Mail. For a
  [domain hosted directly by Proton](https://proton.me/support/custom-domain-cloudflare),
  verify the domain TXT record, the support address or alias, both MX records and their
  priorities. Create all required addresses before moving MX records. If the address
  forwards to Proton, verify that route and its destination before changing MX.
- **Sending mail.** Check [Mailtrap's domain verification](https://docs.mailtrap.io/general/sending-domain)
  for the `MAIL_FROM` domain. Keep Mailtrap's verification and DKIM records alongside
  Proton's own DKIM selectors. Verifying a sender does not require moving inbound mail.
- **Shared policy.** Keep one SPF record per hostname and one DMARC policy at
  `_dmarc.snapcopy.cc`. Mailtrap handles SPF through its verification record. Preserve
  [Proton's SPF and DKIM settings](https://proton.me/support/custom-domain) for replies sent
  from the domain. Review an existing DMARC policy before applying either provider's example.

## Rocky Linux 9

### DigitalOcean Droplet

Check the Rocky Linux host firewall and any
[DigitalOcean Cloud Firewalls](https://docs.digitalocean.com/products/networking/firewalls/how-to/configure-rules/)
attached to the Droplet. Review IPv4 and IPv6 where enabled. Keep an existing SSH session
open until a second session succeeds after any change.

| Traffic        | What to check                                                                                                                                                             |
|----------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| HTTPS to Nginx | Restrict TCP 443 to [Cloudflare's IP ranges](https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/).                                           |
| SSH and SCP    | Restrict the SSH port to trusted administration sources.                                                                                                                  |
| NestJS         | Keep TCP 3000 private. Nginx connects to `127.0.0.1:3000`.                                                                                                                |
| Outbound       | Allow DNS and HTTPS for Mailtrap and package downloads. [SMTP restrictions](https://docs.digitalocean.com/products/droplets/details/limits/) do not affect the HTTPS API. |

Nginx passes `$remote_addr` to the API, which limits transfer creation by client address.
If unrelated visitors share a rate limit, check the host's
[visitor IP configuration](https://developers.cloudflare.com/support/troubleshooting/restoring-visitor-ips/restoring-original-visitor-ips/).
Cloudflare IP ranges are shared between customers. Authenticate origin requests before
trusting `CF-Connecting-IP`. The site file alone does not configure that trust.

Before staging an upgrade, run these read-only checks on the Droplet from `/opt/snapcopy/api`.
Use the actual storage roots if they differ from the template.

```bash
systemctl is-active nginx snapcopy-api
df -h --output=target,avail,pcent,iavail,ipcent /opt/snapcopy/api /var/www/snapcopy/ui \
  /var/lib/snapcopy/uploads /var/lib/snapcopy/secure-uploads
```

Expect both services to be active. Check free space and inodes for uploads, previews, staged
builds and rollback copies. The API's shared storage budget covers only the two upload roots.
If access breaks after a firewall change, restore the previous rules from the open session
or DigitalOcean control panel. Recheck the [public site](#public-site) and
[both sharing modes](#api-and-transfer-access).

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

Check the [public settings](#verify-public-settings), [public site](#public-site) and
[both sharing modes](#api-and-transfer-access).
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

The homepage and privacy policy serve their prerendered HTML. Direct requests for `/secure`,
`/download/:uuid` and `/secure/download/:uuid` use the `index.csr.html` client shell.
Nginx forwards `/api/v2/transfer/:uuid` as `/transfer/:uuid` and
`/api/v2/secure/transfer/:uuid` as `/secure/transfer/:uuid`. Requests under `/api/` that omit
the version or specify an unsupported version return `404` without serving the web app. Nginx streams
uploads and downloads and forwards the `Authorization` header. Keep `proxy_ignore_client_abort off`
so Nginx closes the upstream connection when it detects a cancelled upload. Allow `HEAD`
through the proxy and CDN so status checks reach the API.
Keep `Date` and `Transfer-Expires-At` on responses for active transfers. Whole-transfer
deletion at `DELETE /api/v2/transfer/:uuid` and `DELETE /api/v2/secure/transfer/:uuid` leaves no
deadline. Keep Cloudflare caching disabled for `/api/v2/*` and configure
the origin to accept client IPs only from trusted proxies before forwarding `$remote_addr`.

The 102 MiB request limit applies to `/api/v2/upload/:uuid` and `/api/v2/secure/upload/:uuid`.
The API checks `Content-Length` and counts incoming bytes independently. For the whole multipart
request, Standard uses the smaller of the file and transfer limits. Secure uses the transfer
limit because the request can include a preview. Both modes cap the payload at available storage
and allow another 64 KiB for framing. This allowance does not increase file or storage limits.
Keep request buffering disabled so the API can return `413` before the upload finishes.

The web app caps each Secure preview at 1 MiB before encryption. Each encrypted part adds
a 24-byte header and 17 bytes per 1 MiB chunk. With the default 100,000,000-byte original,
a full preview and 64 KiB for framing, allow 101,115,809 bytes per request. This fits the
Nginx limit of 102 MiB (106,954,752 bytes). The API has no separate preview size limit.
For larger previews or a higher `MAX_FILE_BYTES`, check the combined request size and adjust
the upload limit here and at every upstream proxy as needed. Check the zone's
[Maximum Upload Size](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/)
against the entire request. Raising the Nginx limit alone cannot fix an edge `413`.
Other paths allow 1 MiB. See the
[Nginx request body limit](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size).

By default the API allows 1,000 originals and 1 GiB per transfer. Standard and Secure
share 10 GiB of storage, 16 simultaneous uploads and 10,000 active transfers. Configure these
limits in the API environment. Each request uploads one original.

The shared proxy uses [`expires off`](https://nginx.org/en/docs/http/ngx_http_headers_module.html#expires)
to preserve the API's `Cache-Control: no-store` on settings and transfers.
Nginx [hides the upstream copy](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_hide_header)
of `X-Content-Type-Options` because the server already sends `nosniff` on every response.
Keep `proxy_intercept_errors off` and preserve the API status and JSON body through Cloudflare.
Transfer creation and uploads can include an optional top-level `code` for more specific feedback.
The web app uses the HTTP status for retries and falls back to a status-based message when
settings or a matching code are missing. A proxy can return its own `413` before the API sees
the request. Check the request size at each hop if the expected API response is missing.

| HTTP | Possible API codes                                                                |
|------|-----------------------------------------------------------------------------------|
| 400  | `FILENAME_TOO_LONG`                                                               |
| 413  | `FILE_TOO_LARGE`, `TRANSFER_TOO_LARGE`, `FILE_COUNT_EXCEEDED`, `STORAGE_FULL`     |
| 503  | `UPLOAD_LIMIT_REACHED`, `TRANSFER_LIMIT_REACHED`                                  |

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

Changing only the cache headers requires no Angular rebuild. After reloading Nginx, check the
[Cloudflare cache rules](#cache-rules-and-html) and [Lighthouse report](#lighthouse-and-search-console).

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

These steps update an existing installation. Build the API and web app at version 2.0.1.
When upgrading from 2.0.0, keep the server's API `.env` and the existing `/api/v2` routes.
The settings endpoint needs no new variable or dedicated Nginx location. You can apply the
[Nginx header and cancellation changes](#copy-the-nginx-site) separately. A graceful reload
leaves the API running.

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

From the local `snap-copy-api` checkout, install locked dependencies and run the release checks.
`npm run check` finishes with the production build. Set `FFMPEG_PATH` in the shell if FFmpeg
is outside `PATH` and confirm the video tests run when deploying video preview support.
Review the dependency audit before staging the build. The Nest CLI's `npm run deploy` command
targets Mau and is separate from this Droplet workflow.

```bash
npm ci
npm run check
npm audit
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
release checks. `npm run check` runs the formatter in check mode, both linters, configuration
tests and unit tests. It then builds the site and validates the CSP placeholders. Stage the
complete browser directory, including `.well-known`, the privacy page, worker, bundles and
source maps. Copying the directory by name preserves hidden files. A shell wildcard such as
`browser/*` can omit them.

```bash
npm ci
npm run check
scp -r dist/snap-copy-web/browser root@ssh.snapcopy.cc:/var/www/snapcopy/ui.next
```

On the server, confirm the files are directly inside the staging directory. Check that Nginx can
read the files and traverse the directories, including under the host's SELinux policy.

```bash
cd /var/www/snapcopy/ui.next
test -f index.html && test -f index.csr.html && test -f privacy-policy/index.html
test -f llms.txt && test -f robots.txt && test -f sitemap.xml
test -f favicon.ico && test -f icon.svg && test -f icon.png
test -f snap-scrape.svg && test -f social-preview.jpg
test -f worker-*.js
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

After confirming the API started, [check its public settings](#verify-public-settings) on
loopback. If the existing proxy already serves `/api/v2`, check the public endpoint too.
Then switch the site directories on the server. Keep both `.previous` directories until
verification is complete. Use the matching web build for the [upload and listing checks](#api-and-transfer-access).
An older build may expect the previous file identifier field.

```bash
cd /var/www/snapcopy && mv -T ui ui.previous && mv -T ui.next ui
```

If the proxy configuration changed, [apply the staged Nginx site](#copy-the-nginx-site)
during the same maintenance window. Keep the site in maintenance until the direct API and public
`/api/v2` checks pass in both sharing modes. If validation fails, restore the matching builds
and proxy settings together.

## Verify and roll back

### Verify public settings

On the Droplet, run the first check from `/opt/snapcopy/api` after the API starts.

```bash
curl --fail --silent --show-error --max-time 10 --include http://127.0.0.1:3000/environment
```

From the local `snap-copy-ops` checkout, run the same check through the public proxy.

```bash
curl --fail --silent --show-error --max-time 10 --include https://snapcopy.cc/api/v2/environment
```

Compare both responses with the [four public settings](#public-transfer-settings) and the
effective service configuration, including any systemd overrides. Check for HTTP 200,
`application/json` and `Cache-Control: no-store` at both hops. After updating Nginx, verify
the public response includes `X-Content-Type-Options: nosniff` exactly once. If loopback works
but the public URL returns HTML or `404`, check the proxy route. If the response is cached,
check the Cloudflare bypass for `/api/v2/*`. Keep the full server environment out of diagnostics.

### API and transfer access

On the server in `/opt/snapcopy/api`, check startup and send read-only requests for an unused
UUID. Both checks should return `404`. A connection error or `502` requires investigation.
For a positive test, repeat with an active test transfer in its own mode and check for
`204`, `Date`, `Transfer-Expires-At` and `Cache-Control: no-store`.

```bash
systemctl status snapcopy-api --no-pager
journalctl -u snapcopy-api -n 50 --no-pager
id=$(cat /proc/sys/kernel/random/uuid)
curl --silent --show-error --head --max-time 10 "http://127.0.0.1:3000/transfer/$id"
curl --silent --show-error --head --max-time 10 "http://127.0.0.1:3000/secure/transfer/$id"
```

Use disposable test data and separate sender and recipient browser sessions. Repeat the following
checks in Standard Share and Secure Share. Keep links, transfer IDs, keys and tokens out of
diagnostics.

1. Upload a small image. In the sender's Network panel, inspect `POST /api/v2/upload/:uuid` or
   `POST /api/v2/secure/upload/:uuid`. Expect HTTP 200 and one object with `slug`,
   `filename`, `size`, `expiresAt`, `thumbnailUrl` and `thumbnailLargeUrl`. Confirm **Completed**
   and the local expiration time appear immediately. The sender should make no requests to
   either download endpoint, including on retry.
2. Start a second file. Throttle the connection if needed. While uploading, Share should show a
   spinner and stay disabled. Select **Cancel** during the second upload. You can share the first
   file while paused once any Secure manifest is saved. **Continue** should restart only the
   interrupted file and proceed through the queue.
3. Once both files are available, open the QR link on a second device. Match the first upload
   to its entry in the recipient's `files` array by `slug`. Verify that download and preview
   requests use the same slug unchanged. Check the displayed filenames. On mobile, check memory
   use and timing. In Secure Share, unlock
   with the separately shared key, select **Relock** and unlock again. Download one file, then
   select **Download** to save the remaining checked files. Compare the saved bytes with the
   originals. Repeating a completed selection should ask for confirmation.
4. Check `HEAD /api/v2/transfer/:uuid` and `HEAD /api/v2/secure/transfer/:uuid` with active
   transfers in their respective modes. Verify the same status and headers through Cloudflare.
   Repeating a check, reading as a recipient or rejecting an upload must leave the transfer
   deadline unchanged. A later successful upload can extend access without moving the first
   file's expiry.
5. Cancel a removal confirmation and verify no `DELETE` was sent. Start a third upload, pause
   it and confirm **Delete All**. Expect one `DELETE /upload/:uuid/:slug` per
   completed file under the mode's API base, from the bottom of the list up. Pending and failed
   uploads clear locally. A missing file (`404`) counts as removed. Other failures leave the
   affected rows available for retry. The web app leaves the transfer open for new uploads.
6. Let a separate test file expire. Check that the API stops serving the original and its preview
   before cleanup removes them. An expired transfer should return `404` on the status check.

#### Upload rejections

In staging, use small disposable files and a file limit low enough to exercise the API within
the proxy body limits. Check the browser's Network panel in both modes.

- **Settings loaded.** After the public settings request succeeds, select an oversized file
  followed by a small one. The browser should skip the oversized file before upload or
  encryption, explain the rejection and send the small file.
- **Settings unavailable.** Block only `/api/v2/environment` in the test browser before reloading
  the page. Repeat the selection. The oversized file should now reach the API and return `413`
  without an automatic retry. The browser can finish sending the body before reporting the
  response. Verify the rejected file is absent from the listing and the small file succeeds.
- **Server feedback.** Remove the block and reload. With a low test file-count limit, exceed
  the count using distinct small files. Expect `413` with `code: FILE_COUNT_EXCEEDED` and a
  message showing the configured count. Restore any changed staging settings, restart the API
  and [check the effective values](#verify-public-settings) again.

### Verify support email

For an authorized delivery test, use a test address you control and a short, recognizable
message. Leave out transfer links, keys and personal data. These checks send real mail.

1. Send a direct message to <support@snapcopy.cc> and confirm it arrives in Proton Mail.
   If it fails, check the [inbound route](#mail-dns-in-cloudflare), forwarding destination
   if applicable, and the inbox filters.
2. Submit the **Support** form once. In the browser's Network panel, check for
   `POST /api/v2/mail` and HTTP 200 with `{"sent":true}`. This confirms Mailtrap accepted
   the request. Check [Mailtrap Email Logs](https://docs.mailtrap.io/email-live-sending/analytics/logs)
   for the delivery event, then find the message in Proton Mail, including Spam.
3. Check the configured subject, the submitted subject in the body and the recipient shown
   when you select **Reply**. It should be the test address. Discard the draft.

An API `400` indicates invalid form data. For an API `502` with `Unable to send support email`,
check the sending domain, token permissions and outbound HTTPS from the Droplet. If the
gateway returned HTML instead of the API error, check Nginx and Cloudflare first. The app
doesn't retry automatically. Check the delivery event before resubmitting after a timeout.
Keep message bodies, addresses and credentials out of shared diagnostics.

If a change breaks delivery, restore the affected DNS records or the
[previous API environment](#copy-the-api-environment) with a valid token. Allow for DNS
propagation and repeat both mail checks. An API restart briefly interrupts both sharing
modes, so [verify transfers](#api-and-transfer-access) after a restart.

### Public site

Run the following Bash checks from the local `snap-copy-web` checkout containing the deployed
browser build. Check the HTTP and `www` redirects first. Each should finish at
`https://snapcopy.cc/privacy-policy` with HTTP 200 and no loop.

```bash
for url in http://snapcopy.cc/privacy-policy https://www.snapcopy.cc/privacy-policy; do
  curl --silent --show-error --location --max-redirs 3 --max-time 30 --output /dev/null \
    --write-out '%{http_code} %{url_effective}\n' "$url"
done
```

Check the canonical host without following redirects.

```bash
for path in / /index.html /index.csr.html /privacy-policy /privacy-policy/ /privacy-policy/index.html \
  /secure /download/deployment-check /secure/download/deployment-check \
  /social-preview.jpg /api/v2/deployment-check; do
  curl --silent --show-error --max-time 30 --dump-header - --output /dev/null "https://snapcopy.cc$path"
done
```

The first nine paths should return HTTP 200 with HTML and `Cache-Control: no-cache`. The preview
should return HTTP 200 as `image/jpeg` with `Cache-Control: no-cache`, and the API check should return
HTTP 404. Check that all six security headers are present, including on the API error. The sample
download URLs check the client shell without using real transfers. Check the raw HTML for
`/secure` and both download paths. Each should have `noindex, nofollow` and omit the canonical
link and `og:url`.

Check that Open Graph, Twitter and the WebApplication JSON-LD all reference the same
1200 × 630 JPEG at `https://snapcopy.cc/social-preview.jpg`. Verify the SVG browser icon,
ICO fallback, PNG Apple touch icon and Snap Scrape footer image against the staged build.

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

Fetch each HTML path twice and confirm the `script-src` nonce changes between responses. HTML
should have no ETag and should remain uncached at Cloudflare (`DYNAMIC` or `BYPASS`).
Check that every `__SNAP_COPY_CSP_NONCE__` placeholder is gone. The root's
`ngCspNonce` and every executable inline script's nonce should match that response's CSP header.
Check compressed responses with `curl --compressed` as well as uncompressed responses.
Repeat an HTML request with its previous `Last-Modified` value in `If-Modified-Since`. It should
return HTTP 200 with a fresh nonce and body.

In a fresh browser session, check the homepage, privacy policy, `/secure` and direct download
URLs in both modes for injected scripts and CSP violations. From each entry point, switch
modes and select the Snap Copy logo.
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
| `/sitemap.xml`                 | `application/xml`  | Canonical HTTPS URLs for the homepage and privacy policy only                                                                       |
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
the original source text. Check the [Developer Resources panel](https://developer.chrome.com/docs/devtools/developer-resources)
for missing maps and inspect the generated maps for `sourcesContent`.

Check that the homepage renders before JavaScript runs and that a direct download URL starts with
the client shell. Use test data to check hydration, dialogs, QR sharing, previews, uploads,
downloads, and support. Look for CSP or hydration errors in the console. With application JavaScript
delayed, click a prerendered control and confirm it takes effect once after hydration. Confirm the
full stylesheet activates, dialogs still work, and the page keeps its initial appearance.

### Lighthouse and Search Console

The web build prerenders the homepage and privacy policy, keeps Angular's startup scripts
inline with CSP nonces and publishes JavaScript source maps. Nginx compresses HTML, JavaScript
and CSS and gives hashed assets a year in the browser cache. Check the public responses after
Cloudflare processes them.

Run [Lighthouse in Chrome DevTools](https://developer.chrome.com/docs/devtools/lighthouse)
against `https://snapcopy.cc/` and `https://snapcopy.cc/privacy-policy`.
Use a clean browser profile, **Navigation** mode and **Clear storage**. Check
Performance, Accessibility, Best Practices and SEO. Run
mobile and desktop separately. Compare the same URL, device and throttling settings across
several runs. Record the build, Chrome version and repeated findings with the report.
Keep private transfer URLs and support submissions out of audits.

| Finding                               | What to check on Snap Copy                                                                                                                                                                      |
|---------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Cache lifetime                        | Check the exact URL. Hashed bundles, fonts and images should have a year. Keep fixed-name icons and the social preview revalidating.                                                            |
| Slow startup                          | Compare [origin compression](#origin-compression) with the public `Content-Encoding`. Look for unexpected requests for the former `inline-*.js` scripts.                                        |
| Missing source maps or console errors | Check [maps from the same build](#source-maps-and-browser-checks), the HTML nonce and [Cloudflare script injection](#cache-rules-and-html).                                                     |
| Accessibility                         | Check button names at mobile widths, keyboard focus in Support and confirmation dialogs, and text contrast on the dark background.                                                              |
| SEO and discovery                     | Check canonical URLs, titles, descriptions and [public metadata](#public-metadata-and-android-app-links). Verify that `/llms.txt` returns the actual guide even if the audit marks it optional. |

The [Use efficient cache lifetimes](https://developer.chrome.com/docs/performance/insights/cache)
insight expects at least 30 days for cacheable subresources. If a hashed asset still appears,
compare its Nginx and Cloudflare headers, purge the stale URL and rerun the audit. Review
provider-controlled assets separately.

In Google Search Console, check `https://snapcopy.cc/sitemap.xml` and inspect its two HTTPS
destinations. [Page with redirect](https://support.google.com/webmasters/answer/7440203)
is expected for HTTP and `www` aliases. Inspect the canonical destination separately.
Keep `/secure` and both download routes out of the sitemap with `noindex, nofollow`.

### Roll back

1. If either release fails verification, keep the site in maintenance and stop `snapcopy-api`.
   Move the failed build artifacts into a separate directory for investigation. Restore the
   previous `dist`, `package.json`, `package-lock.json` and `node_modules` together from
   `/opt/snapcopy/api.previous/`. Preserve both upload roots and the server's `.env`.
2. If the web build was switched, move the failed site aside and restore the entire
   `/var/www/snapcopy/ui.previous` directory as `/var/www/snapcopy/ui`. Restore the matching
   service settings if they changed.
3. Restore any changed Cloudflare cache rules and [restore the previous Nginx site](#copy-the-nginx-site)
   if it changed. Start `snapcopy-api` and purge affected Cloudflare URLs. Rerun the API, browser
   and public header checks for both modes with the restored build's API prefix. Existing browser
   cache lifetimes still apply, so keep using a new hashed filename whenever an asset changes.

When restoring 2.0.0, keep the `/api/v2` proxy and restore the matching web build. That API
uses the previous file identifier field and predates `GET /environment`, upload error codes
and per-file deadlines in upload responses.
Skip the public settings and upload metadata checks for that version. Reload both browser
sessions and verify uploads, downloads, deletion and expiration in both modes before ending
maintenance.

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
