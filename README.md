# Snap Copy Ops

This guide covers [Snap Copy](https://snapcopy.cc/) production configuration [2.0.0](VERSION),
the [web app](https://github.com/ricardosaracino/snap-copy-web) and the
[SQLite-backed API](https://github.com/ricardosaracino/snap-copy-api). Build each application
in its own checkout. This configuration targets Web and API 2.2.0. Pushing to this repository does not deploy a release.

**Every API deployment permanently clears all transfers.** This includes redeploying the
same build and rolling back. Stop the API, clear Standard and Secure uploads and SQLite,
then install the target build's complete schema. Follow the [SQLite WAL runbook](handoffs/sqlite-wal.md).
Normal restarts, reboots and web-only or configuration-only changes keep the existing store.

**[Preflight checks](#preflight-checks)** · [Production layout](#production-layout) · [Deployment](#deployment) · [Verification and rollback](#verify-and-roll-back) · [Lighthouse](#lighthouse-and-search-console) · [Local checks](#local-checks)

[Privacy policy](PRIVACY.md) · [MIT license](LICENSE) · [Agent guide](AGENTS.md) · [Changelog](CHANGES.md)

| Task                        | Where to start                                                                                                                                            |
|-----------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------|
| Deploy a release            | [Preflight](#preflight-checks) · [Deploy the API](#deploy-the-api) · [Deploy the web app](#deploy-the-web-app)                                            |
| Update a configuration file | [Deploy the Environment](#deploy-the-environment) · [API service](#deploy-the-api-service) · [Deploy Nginx](#deploy-nginx)                                |
| Check a deployment          | [Public settings](#verify-public-settings) · [Transfers](#api-and-transfer-access) · [Public site](#public-site) · [Support email](#verify-support-email) |
| Recover from a failure      | [Roll back](#roll-back)                                                                                                                                   |
| Review application settings | [Web build](#web-build) · [Public transfer limits](#public-transfer-settings) · [Nginx routing](#routing-and-response-headers)                            |
| Review infrastructure       | [Droplet](#digitalocean-droplet) · [Cloudflare](#cloudflare) · [Mailtrap and Proton Mail](#mailtrap-and-proton-mail)                                      |

## Production layout

Cloudflare forwards HTTPS requests to Nginx on a DigitalOcean Droplet running Rocky Linux 9.
Nginx serves the Angular app and proxies `/api/v2/` to NestJS on the same host. The API stores
transfer metadata in SQLite WAL, originals and previews in private directories, and sends
support messages through Mailtrap.

| Component                                  | Production setting                |
|--------------------------------------------|-----------------------------------|
| Public site                                | `https://snapcopy.cc`             |
| Public API                                 | `https://snapcopy.cc/api/v2`      |
| SSH and SCP                                | `ssh.snapcopy.cc`                 |
| [Nginx site](snapcopy.conf)                | `/etc/nginx/conf.d/snapcopy.conf` |
| Web root                                   | `/var/www/snapcopy/`              |
| API upstream                               | `http://127.0.0.1:3000`           |
| [API service](snapcopy-api.service)        | `snapcopy-api`                    |
| API working directory                      | `/opt/snapcopy/api`               |
| [API environment template](api.env)        | `/etc/snapcopy/api.env`           |
| Transfer storage root                      | `/var/lib/snapcopy/v2/`           |
| [SQLite WAL](handoffs/sqlite-wal.md)       | `/var/lib/snapcopy/v2/database/snapcopy.db` |

Run SSH and SCP from the named local checkout with OpenSSH in Windows CMD, PowerShell 7+
or Bash. The [public site checks](#public-site) require Bash.

**Windows CMD (including CMD in Cmder).** Keep the double quotes around each remote
command. With single quotes, CMD interprets `&&` locally and sends only part of the command
to the Droplet. Leave delayed expansion off so CMD passes `!` through unchanged.

The examples use `root@ssh.snapcopy.cc` to manage files and services on the Droplet.
Check live DNS, firewall and mail settings in the provider dashboards before editing them.

### Upgrade requirements

- **Web root.** Keep `index.html` directly in `/var/www/snapcopy/`. If the site still uses
  a subdirectory, save the previous tree outside the web root during maintenance and place
  the browser files, including `.well-known`, directly in the root. Align the
  [API environment](#deploy-the-environment) and [Nginx site](#deploy-nginx) before
  [checking both modes](#api-and-transfer-access). If checks fail, restore the saved layout
  and [roll back](#roll-back) the affected configuration files.
- **Storage.** The API requires `DATABASE_PATH` and the current schema (4). Use the
  [private paths](#api-environment) in the production template. There is no migration.
  Announce downtime and loss of active transfers before closing traffic.
- **Clients.** Coordinate API, Web, Windows and Android on the UUID-only `/api/v2` contract.
  Uploads and listings return `uuid` for file requests and a separate `filename`.
  Check [client readiness](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/handoffs/project-suite.md#release-sequence)
  and test both modes before opening traffic.
- **Logs.** Keep site access logging off. Protect error logs and external diagnostics, which can include private paths.
- **Live updates.** Install the [Nginx site](#deploy-nginx) before testing intake and receipts.
  Set `EVENT_ORIGINS=https://snapcopy.cc`. Bypass the cache for `/api/v2/*` and allow
  WebSocket upgrades at the edge. Follow the [delivery checks](#delivery-checks).

### Preflight checks

1. Confirm the target versions and Node.js requirements in the
   [API](https://github.com/ricardosaracino/snap-copy-api#local-development) and
   [web](https://github.com/ricardosaracino/snap-copy-web#getting-started)
   checkouts. Run the [local configuration checks](#local-checks) in `snap-copy-ops`.
2. Check that `/opt/snapcopy/api` and `/var/www/snapcopy/` are ordinary directories.
   Keep uploads outside both. The `dist` directory and web root must contain only generated
   files because deployment clears them after backup.

3. Before releasing the matching clients, check the signed APK the Web footer links to.
   With a JDK on `PATH` or `JAVA_HOME` set, and the Android SDK Build Tools directory on
   `PATH` (or `AAPT2` set to the full path to `aapt2` or `aapt2.exe`), run
   the following from the Ops checkout. Supply the local Android and Web directories if
   they differ from the example. Run after signing and before reopening traffic.

```bash
node scripts/check-apk.mjs ../snap-copy-android ../snap-copy-web
```

The [APK check](scripts/check-apk.mjs) compares the application ID, version name and code,
SHA-256 file and both App Links documents. It runs `lib/apksigner.jar verify` from the SDK
and checks that App Links authorize the actual signer and package. Resolve any failure
before publishing. Follow the
[Android release procedure](https://github.com/ricardosaracino/snap-copy-android/blob/main/docs/github-releases.md)
to verify the signing certificate and publish the signed APK and checksum together. Verify
the Windows Store package separately with the [submission checklist](https://github.com/ricardosaracino/snap-copy-windows/blob/main/docs/store/SUBMISSION.md).

**Local · `snap-copy-ops`** — Check the services and available space on the Droplet.
If `service` is missing, install `initscripts-service` on the Rocky Linux 9 Droplet
before deploying. The status checks use `--lines=0` to omit journal entries.
Run the [one-time directory setup](#deploy-the-environment) so all three private paths
exist. Check the embedded SQLite version using the [runbook](handoffs/sqlite-wal.md).

```cmd
ssh root@ssh.snapcopy.cc "service nginx status --no-pager --lines=0"
ssh root@ssh.snapcopy.cc "service snapcopy-api status --no-pager --lines=0"
ssh root@ssh.snapcopy.cc "df -h --output=target,avail,pcent,iavail,ipcent /opt/snapcopy/api /var/www/snapcopy/ /var/lib/snapcopy/v2/uploads /var/lib/snapcopy/v2/secure-uploads /var/lib/snapcopy/v2/database"
```

**Expected.** Both services report `active (running)` on an existing installation. Allow
space and inodes for build backups, dependencies, uploads and previews. Reserve additional
space for SQLite and WAL growth outside the transfer budget.

If video previews are enabled, set `FFMPEG_PATH` when needed and confirm the video tests run.
Check [FFmpeg](#optional-video-previews) on the Droplet before stopping the API.

## Deployment

On existing installations, SSH replaces each build or configuration `.bak` with the live copy,
then SCP uploads the new files. Follow the instructions for your type of deployment. The `&&`
between steps stops the sequence on failure. In CMD, keep `^` as the last character on each
continued line. For PowerShell 7+ or Bash, expand the block below the CMD example.

To run only the backup, copy the first line through its closing double quote.

**Stop on error.** Keep traffic closed and [check recovery](#roll-back) before retrying.
Build and configuration backups never include transfer data.

For a release, check the [upgrade requirements](#upgrade-requirements) and
[preflight checks](#preflight-checks). Deploy the API before the web app in one maintenance
window. Deploy the API environment, systemd unit or Nginx site only when that file changes.

### Deploy the API

**Local · `snap-copy-api`** — Run the checks, build and review the audit. `npm run check`
ends with `npm run build`. Confirm `dist/main.js`, `dist/openapi.yaml`, `dist/database/install.js` and `dist/database/sqlite.worker.js` exist.

```bash
npm ci
npm run check
npm audit
```

**1. Stop and stage.** Close traffic. Back up the build to `/opt/snapcopy/api.bak`,
stop the API, replace the build and install production dependencies. These commands
deliberately leave the API stopped. Both modes are offline until verification finishes.
Have the [environment](#deploy-the-environment) and [unit](#deploy-the-api-service) ready.

On a new host, provision the `snapcopy` account and group, create the empty
`/opt/snapcopy/api` directory readable by that account, and install the environment
and unit without starting the service. Start the block at `scp` only on a first install.
When updating either configuration file alongside a build, keep the API stopped and
follow the offline instructions below before step 2.

**Windows CMD**

```cmd
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy && test -s api/dist/main.js && test ! -L api && rm -rf -- api.bak && cp -a api api.bak" && ^
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy/api && service snapcopy-api stop && rm -rf -- dist" && ^
scp -r dist package.json package-lock.json root@ssh.snapcopy.cc:/opt/snapcopy/api/ && ^
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy/api && test -s dist/main.js && test -s dist/openapi.yaml && test -s dist/database/install.js && test -s dist/database/sqlite.worker.js && chmod -R a+rX dist && SCARF_ANALYTICS=false npm ci --omit=dev --ignore-scripts"
```

<details>
<summary>PowerShell 7+ and Bash</summary>

```bash
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy && test -s api/dist/main.js && test ! -L api && rm -rf -- api.bak && cp -a api api.bak" &&
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy/api && service snapcopy-api stop && rm -rf -- dist" &&
scp -r dist package.json package-lock.json root@ssh.snapcopy.cc:/opt/snapcopy/api/ &&
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy/api && test -s dist/main.js && test -s dist/openapi.yaml && test -s dist/database/install.js && test -s dist/database/sqlite.worker.js && chmod -R a+rX dist && SCARF_ANALYTICS=false npm ci --omit=dev --ignore-scripts"
```

</details>

**2. Reset storage on every API deployment.** On the Droplet, run section 2 of the
[SQLite WAL runbook](handoffs/sqlite-wal.md). Clear both upload roots including hidden
files, then clear the private database directory including the identity and WAL sidecars.
The block runs the compiled `db:init` installer as `snapcopy`. Require successful initialization
of the selected build's schema before starting the service. Never run this step on a restart.

**3. Start and verify.** Local · `snap-copy-api` · CMD, PowerShell 7+ or Bash. Run only
after step 2 succeeds. On first install, also [enable the service at boot](#deploy-the-api-service)
after verification.

```cmd
ssh root@ssh.snapcopy.cc "service snapcopy-api start && service snapcopy-api status --no-pager --lines=0"
```

Expect `active (running)` and the correct schema with WAL enabled. Check that previous
links fail, then check [public settings](#verify-public-settings) and
[transfers in both modes](#api-and-transfer-access) with the matching web build.

### Deploy the web app

**Local · `snap-copy-web`** — Confirm the [public API base](#web-build). `npm run check`
tests and builds the app, then validates the CSP placeholders.

```bash
npm ci
npm run check
```

**Deploy.** Replace `/var/www/snapcopy.bak` with a copy of `/var/www/snapcopy/`, then
clear the live directory and upload the browser build. The trailing `/.` includes
`.well-known`. Both modes may be unavailable during the upload. Nginx serves the new
files immediately.

**Windows CMD**

```cmd
ssh root@ssh.snapcopy.cc "cd /var/www && test -s snapcopy/index.html && test ! -L snapcopy && rm -rf -- snapcopy.bak && cp -a snapcopy snapcopy.bak" && ^
ssh root@ssh.snapcopy.cc "cd /var/www && find snapcopy -xdev -mindepth 1 -delete" && ^
scp -r dist/snap-copy-web/browser/. root@ssh.snapcopy.cc:/var/www/snapcopy/
```

<details>
<summary>PowerShell 7+ and Bash</summary>

```bash
ssh root@ssh.snapcopy.cc "cd /var/www && test -s snapcopy/index.html && test ! -L snapcopy && rm -rf -- snapcopy.bak && cp -a snapcopy snapcopy.bak" &&
ssh root@ssh.snapcopy.cc "cd /var/www && find snapcopy -xdev -mindepth 1 -delete" &&
scp -r dist/snap-copy-web/browser/. root@ssh.snapcopy.cc:/var/www/snapcopy/
```

</details>

**Verify.** Check the [deployed files](#verify-the-web-files), [public site](#public-site)
and [transfers in both modes](#api-and-transfer-access).

<a name="copy-the-api-environment"></a>
<a name="deploy-the-api-environment"></a>

### Deploy the Environment

**Local · `snap-copy-ops`** — Review the [API settings](#api-environment) in [`api.env`](api.env).
For an existing [API service](#deploy-the-api-service), check the paths systemd uses on the
Droplet without printing its environment.

```cmd
ssh root@ssh.snapcopy.cc "systemctl show snapcopy-api -p WorkingDirectory -p EnvironmentFiles"
```

**Expected.** `WorkingDirectory` is `/opt/snapcopy/api` and `EnvironmentFiles` includes
`/etc/snapcopy/api.env`. Resolve any mismatch before uploading.

**One-time storage setup.** Verify the parent directories are real, local and controlled
by root. Create the three dedicated directories for `snapcopy:snapcopy` on the Droplet.
Check systemd has no overrides for `UPLOAD_DIR`, `SECURE_UPLOAD_DIR` or `DATABASE_PATH`.

```cmd
ssh root@ssh.snapcopy.cc "install -d -m 0700 -o snapcopy -g snapcopy /var/lib/snapcopy/v2/uploads /var/lib/snapcopy/v2/secure-uploads /var/lib/snapcopy/v2/database"
```

**First installation only.** If `/etc/snapcopy/api.env` is missing, create the directory
and a root-only file for systemd. Follow the offline instructions below.

```cmd
ssh root@ssh.snapcopy.cc "mkdir -p -m 0750 /etc/snapcopy && cd /etc/snapcopy && test ! -e api.env && test ! -L api.env && install -m 0600 -o root -g root /dev/null api.env"
```

Before uploading, replace `REPLACE_BEFORE_DEPLOY_DO_NOT_COMMIT` with the Mailtrap token
or omit the line if the service receives it separately. **Git tracks the local template.**
Restore the placeholder immediately after the upload attempt and never stage credentials.

**During an API deployment or first installation.** With the service stopped, run only
the backup line (existing file only) and the `scp` line below, each without trailing shell
operators. Verify root ownership, mode `0600`, the three paths and removal of the placeholder.
Continue with the [unit](#deploy-the-api-service) or [API deployment](#deploy-the-api).
Do not run the restart line before initializing SQLite.

**Configuration-only change.** Use the full block only for an existing working store
with unchanged storage paths. Restarting the API briefly interrupts both modes and closes
Receive intake. It preserves unexpired files.

**Windows CMD**

```cmd
ssh root@ssh.snapcopy.cc "cd /etc/snapcopy && test -s api.env && rm -f -- api.env.bak && cp -p api.env api.env.bak" && ^
scp api.env root@ssh.snapcopy.cc:/etc/snapcopy/api.env && ^
ssh root@ssh.snapcopy.cc "cd /etc/snapcopy && test -s api.env && ! grep -q REPLACE_BEFORE_DEPLOY_DO_NOT_COMMIT api.env && service snapcopy-api restart && service snapcopy-api status --no-pager --lines=0"
```

<details>
<summary>PowerShell 7+ and Bash</summary>

```bash
ssh root@ssh.snapcopy.cc "cd /etc/snapcopy && test -s api.env && rm -f -- api.env.bak && cp -p api.env api.env.bak" &&
scp api.env root@ssh.snapcopy.cc:/etc/snapcopy/api.env &&
ssh root@ssh.snapcopy.cc "cd /etc/snapcopy && test -s api.env && ! grep -q REPLACE_BEFORE_DEPLOY_DO_NOT_COMMIT api.env && service snapcopy-api restart && service snapcopy-api status --no-pager --lines=0"
```

</details>

**Verify.** Expect `active (running)`. Check [public settings](#verify-public-settings) and
[upload and download a new file in each mode](#api-and-transfer-access).
Check [support email](#verify-support-email) if mail settings changed.

### Deploy the API service

**Local · `snap-copy-ops`** — Install [`snapcopy-api.service`](snapcopy-api.service) at
`/etc/systemd/system/snapcopy-api.service` on the Droplet. The unit runs
`/usr/bin/node dist/main.js` as user and group `snapcopy` in `/opt/snapcopy/api`.
Confirm the account exists and the [environment file and storage directories](#deploy-the-environment)
are ready. The build and dependencies must be readable before the first start.

**During an API deployment or first installation.** Keep the API stopped. Run the backup
line (existing unit only) and the `scp` line from the block below without trailing shell
operators. Validate and reload the unit with this separate command, then continue the
[API deployment](#deploy-the-api). Skip the restart block.

```cmd
ssh root@ssh.snapcopy.cc "cd /etc/systemd/system && systemd-analyze verify ./snapcopy-api.service && systemctl daemon-reload"
```

**Unit-only change.** Use the full block only with an existing working store. The restart
briefly interrupts both modes. Never add cleanup or initialization to the service unit.

**Windows CMD**

```cmd
ssh root@ssh.snapcopy.cc "cd /etc/systemd/system && test -s snapcopy-api.service && rm -f -- snapcopy-api.service.bak && cp -p snapcopy-api.service snapcopy-api.service.bak" && ^
scp snapcopy-api.service root@ssh.snapcopy.cc:/etc/systemd/system/snapcopy-api.service && ^
ssh root@ssh.snapcopy.cc "cd /etc/systemd/system && test -s snapcopy-api.service && systemd-analyze verify ./snapcopy-api.service && systemctl daemon-reload && service snapcopy-api restart && service snapcopy-api status --no-pager --lines=0"
```

<details>
<summary>PowerShell 7+ and Bash</summary>

```bash
ssh root@ssh.snapcopy.cc "cd /etc/systemd/system && test -s snapcopy-api.service && rm -f -- snapcopy-api.service.bak && cp -p snapcopy-api.service snapcopy-api.service.bak" &&
scp snapcopy-api.service root@ssh.snapcopy.cc:/etc/systemd/system/snapcopy-api.service &&
ssh root@ssh.snapcopy.cc "cd /etc/systemd/system && test -s snapcopy-api.service && systemd-analyze verify ./snapcopy-api.service && systemctl daemon-reload && service snapcopy-api restart && service snapcopy-api status --no-pager --lines=0"
```

</details>

**Verify.** Check [startup and both sharing modes](#api-and-transfer-access) and
[public settings](#verify-public-settings). If the update fails, [restore the previous unit](#roll-back).
After a successful first installation, enable the service at boot.

```cmd
ssh root@ssh.snapcopy.cc "systemctl enable snapcopy-api"
```

<a name="copy-the-nginx-site"></a>

### Deploy Nginx

**Local · `snap-copy-ops`** — Review [`snapcopy.conf`](snapcopy.conf) against
the [Nginx settings](#nginx-reference-configuration). For an API prefix change, deploy the
matching API and web app first.

**Deploy.** Back up to `snapcopy.conf.bak`, overwrite the site and run `nginx -t` before
restarting Nginx. The restart can interrupt both modes. If the site file does not exist yet,
start at `scp`.

**Windows CMD**

```cmd
ssh root@ssh.snapcopy.cc "cd /etc/nginx/conf.d && test -s snapcopy.conf && rm -f -- snapcopy.conf.bak && cp -p snapcopy.conf snapcopy.conf.bak" && ^
scp snapcopy.conf root@ssh.snapcopy.cc:/etc/nginx/conf.d/snapcopy.conf && ^
ssh root@ssh.snapcopy.cc "cd /etc/nginx/conf.d && test -s snapcopy.conf && nginx -t && service nginx restart && service nginx status --no-pager --lines=0"
```

<details>
<summary>PowerShell 7+ and Bash</summary>

```bash
ssh root@ssh.snapcopy.cc "cd /etc/nginx/conf.d && test -s snapcopy.conf && rm -f -- snapcopy.conf.bak && cp -p snapcopy.conf snapcopy.conf.bak" &&
scp snapcopy.conf root@ssh.snapcopy.cc:/etc/nginx/conf.d/snapcopy.conf &&
ssh root@ssh.snapcopy.cc "cd /etc/nginx/conf.d && test -s snapcopy.conf && nginx -t && service nginx restart && service nginx status --no-pager --lines=0"
```

</details>

**Verify.** Expect a successful configuration test and `active (running)`. Check the
[public site](#public-site), [public settings](#verify-public-settings) and
[transfers in both modes](#api-and-transfer-access).

## Web build

**Local · `snap-copy-web`** — Set the public API base in `.env` or the build shell.
The shell takes precedence. A blank override sends requests to the site root. Remove it
to use the default below and rebuild after any change.

```dotenv
API_BASE_URL=/api/v2
```

The value goes into public JavaScript. Keep credentials, mail settings, limits and retention
in the [API environment](#api-environment). Nginx strips `/api/v2` before proxying requests.

| Feature        | Public API       | Web link                      |
|----------------|------------------|-------------------------------|
| Standard Share | `/api/v2`        | `/download/:uuid`             |
| Secure Share   | `/api/v2/secure` | `/secure/download/:uuid`      |
| Support        | `/api/v2/mail`   | Support dialog in either mode |

### CORS and transfer headers

**Same origin.** No CORS changes are needed. Preserve `Date` and `Transfer-Expires-At` on
active transfers, including `HEAD` responses. The browser reads each file's `expiresAt`
separately. Keep `Content-Length` for progress and `Content-Disposition` for Standard filenames.

**Separate origin.** Build with the full API URL and allow it in the document CSP's
`connect-src`. Configure the API or reverse proxy to allow the specific web origin.

- Handle `OPTIONS` preflights and allow `GET`, `HEAD`, `POST`, `PUT` and `DELETE`.
- Allow `Authorization`, `Content-Type`, `X-Snap-Copy-Claim` and `X-Snap-Copy-Burn`.
- Expose `Content-Disposition`, `Transfer-Expires-At`, `Date`, `Retry-After`,
  `X-Snap-Copy-Claim` and `X-Snap-Copy-Burn` to the browser.
- Set `EVENT_ORIGINS` to the exact browser origin and allow the WSS endpoint in `connect-src`.

## API environment

On the Droplet, the [API service](snapcopy-api.service) uses
`WorkingDirectory=/opt/snapcopy/api` and `EnvironmentFile=/etc/snapcopy/api.env`.
At each start, systemd reads that file and passes its settings to the API through the
process environment. Changing only the environment file requires a service restart.
Reload systemd when [changing the unit](#deploy-the-api-service).

Set `NODE_ENV=production` in the service environment. Run one API process because both
sharing modes use the same in-memory limits, locks and cleanup job.

<a name="api-settings"></a>

Review these [API settings](https://github.com/ricardosaracino/snap-copy-api#configuration)
before you [deploy the environment](#deploy-the-environment).

- **Mail.** Check the [Mailtrap settings](#mailtrap-and-proton-mail). Keep the environment
  file and its backup readable only by root (`0600`).
- **Paths.** Use `UPLOAD_DIR=/var/lib/snapcopy/v2/uploads`,
  `SECURE_UPLOAD_DIR=/var/lib/snapcopy/v2/secure-uploads` and
  `DATABASE_PATH=/var/lib/snapcopy/v2/database/snapcopy.db`. The three private directories
  must be separate, local and owned by the service account (`0700`). Use no symlinks.
  Keep them outside the build and `WEB_ROOT=/var/www/snapcopy/`. The unit uses
  `ProtectSystem=strict` with `ReadWritePaths=/var/lib/snapcopy`. Keep SQLite files private
  (`0600`). See the [SQLite WAL runbook](handoffs/sqlite-wal.md) for initialization.
- **Capacity.** Both modes share 10 GiB of storage, 16 simultaneous uploads and 10,000
  active transfers by default. Move any custom budget from the ignored `SECURE_STORAGE_BYTES`
  to `MAX_STORAGE_BYTES`. Reserve space for metadata, temporary files, releases and other apps.
- **Retention.** Set `UPLOAD_RETENTION_MINUTES` in whole minutes. If it changes, review the
  one-hour wording in the web app, privacy policy, metadata and `llms.txt`.
- **Proxy.** Keep `PORT` private. If it changes, update both Nginx upstream URLs and the checks
  below. If `MAX_FILE_BYTES` increases, review the [upload limits](#upload-limits) at every proxy.

### Public transfer settings

Nginx forwards `GET /api/v2/environment` to `GET /environment`. The request needs no body
or credentials. Expect HTTP 200, `Cache-Control: no-store` and exactly four positive integers.
Keep paths, credentials, storage usage and server capacity private.

| JSON field               | API setting                | Template value | Meaning                                      |
|--------------------------|----------------------------|---------------:|----------------------------------------------|
| `maxFileBytes`           | `MAX_FILE_BYTES`           |      100000000 | Original file bytes before encryption        |
| `maxFilesPerTransfer`    | `MAX_FILES_PER_TRANSFER`   |           1000 | Number of originals in one transfer          |
| `maxTransferBytes`       | `MAX_TRANSFER_BYTES`       |     1073741824 | Stored bytes including previews and manifest |
| `uploadRetentionMinutes` | `UPLOAD_RETENTION_MINUTES` |             60 | File lifetime from upload completion         |

**Browser behavior.** The browser fetches settings once per page load, including on direct
download links. It keeps them across route changes. Prerendering skips the request. Open a
fresh page after [verifying a change](#verify-public-settings).

Uploads proceed without waiting for the five-second settings request. With valid settings,
the browser skips an oversized original or a file that cannot fit in a transfer by itself.
Secure Share includes encryption overhead. If settings are missing or invalid when a file
reaches the front of the queue, the browser sends it to the API. The API always checks
active limits and available storage.

**Expiry.** Each file's `expiresAt` runs from upload completion. Retention also sets the
initial sender deadline. Successful sender operations can renew `Transfer-Expires-At` for
an hour or the configured period if longer, without extending earlier files. Failed requests,
recipient activity and status checks leave it unchanged. Access ends before periodic cleanup
removes expired files.

## Nginx reference configuration

Include [`snapcopy.conf`](snapcopy.conf) inside the `http` block of
`/etc/nginx/nginx.conf`. Keep the global `mime.types` include, default-server rejection blocks,
origin certificate and private key on the Droplet. Use [HTTPS](#dns-and-https) at both the
edge and the origin.

Review the web root, upstream, certificate paths and [upload limits](#upload-limits)
before you [deploy Nginx](#deploy-nginx).

### Routing and response headers

| Request                                                   | Nginx behavior                                                                                                 |
|-----------------------------------------------------------|----------------------------------------------------------------------------------------------------------------|
| `/` and `/privacy-policy`                                 | Serve the corresponding prerendered HTML.                                                                      |
| `/secure`, `/download/:uuid` and `/secure/download/:uuid` | Serve `index.csr.html` for the client app.                                                                     |
| `/api/v2/*`                                               | Strip `/api/v2` and forward the remaining path to NestJS.                                                      |
| Unversioned or unsupported paths under `/api/`            | Return HTTP 404 without the app shell.                                                                         |
| Root-level `.js.map` files                                | Serve [`application/json`](https://nginx.org/en/docs/http/ngx_http_core_module.html#types) or return HTTP 404. |

**Transfers.** The API receives `/transfer/:uuid` or `/secure/transfer/:uuid` for transfer
checks. Stream uploads and downloads with buffering off. Forward `Authorization`
and allow `HEAD` through Nginx and Cloudflare. Keep `proxy_ignore_client_abort off` to
close the upstream connection on cancellation. Configure [trusted proxies](#digitalocean-droplet)
before forwarding `$remote_addr`.

**Headers.** Preserve [`Date` and `Transfer-Expires-At`](#cors-and-transfer-headers) on
active transfers. Deleting a whole transfer with `DELETE /api/v2/transfer/:uuid` or
`DELETE /api/v2/secure/transfer/:uuid` leaves no deadline. Use [`expires off`](https://nginx.org/en/docs/http/ngx_http_headers_module.html#expires)
and disable proxy caching to preserve `Cache-Control: no-store`.

Keep all six [security headers](https://nginx.org/en/docs/http/ngx_http_headers_module.html) at server level with `always` so they apply to errors.
In Nginx 1.20.1, adding `add_header` inside a location overrides inherited headers.
[Hide the upstream copy](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_hide_header) of `X-Content-Type-Options` so clients receive `nosniff` once.

#### Delivery checks

Run these on staging with disposable files in Standard and Secure Copy, in both directions.
Use the browser network panel without exporting private requests or frames.

1. Verify `/api/v2/openapi.yaml` loads and `/api/v2/docs` serves the current contract.
   Check `POST /api/v2/event-tickets` returns 201. Only `/api/v2/events` should upgrade
   to HTTP 101. Confirm a v1 subscription, disconnect, then check for a fresh ticket
   and an HTTP snapshot. The API sends pings every 25 seconds.
2. Confirm one upload appears without a page refresh. Change burn, then fetch an
   original. Require a fresh `X-Snap-Copy-Claim` on each GET and `X-Snap-Copy-Burn: 1`
   only on a protected file. Previews issue no claim. Reject range requests.
3. Check that cancellation before dispatch releases the claim. Web confirms at browser
   handoff and native clients confirm after saving. Check a repeat confirmation with
   the same claim records one receipt. Only a confirmed burn removes the shared file.
4. Reload an ordinary Web sender address. Check that the old grants stop working,
   the file deadlines stay fixed and Secure Copy asks for the key again. End QR intake
   and verify private access ends while an outstanding download can still confirm.
5. If any check fails, keep traffic closed and [roll back](#roll-back) the matching
   builds and configuration together. Every API rollback also starts with empty storage.

#### Upload limits

Each request carries one original. The API defaults to 1,000 originals and 1 GiB per
transfer. Check [Nginx's body limit](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size) and [Cloudflare's Maximum Upload Size](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/)
against the entire multipart request.

- **Nginx.** Allow 102 MiB on `/api/v2/upload/:uuid` and `/api/v2/secure/upload/:uuid`.
  Other paths allow 1 MiB. Disable request buffering so the API can reject an upload early.
- **API.** Check `Content-Length` and count incoming bytes. Standard Share uses the smaller
  of the file and transfer limits. Secure Share uses the transfer limit to accommodate a
  preview. Both cap the payload at available storage and allow 64 KiB for framing without
  raising file or storage limits.
- **Secure Share.** The web app caps previews at 1 MiB before encryption. The API has no
  separate preview limit. Each encrypted part adds a 24-byte header and 17 bytes per 1 MiB
  chunk. A 100,000,000-byte original with a full preview and framing requires
  101,115,809 bytes per request. The Nginx limit is 102 MiB (106,954,752 bytes).

#### API errors

Keep `proxy_intercept_errors off` and preserve the status and JSON body through Cloudflare.
Transfer creation and uploads can include an optional top-level `code`. The web app uses
the HTTP status for retries and as a fallback when settings or a matching code are missing.

| HTTP | Possible API codes                                                            |
|------|-------------------------------------------------------------------------------|
| 400  | `FILENAME_TOO_LONG`                                                           |
| 413  | `FILE_TOO_LARGE`, `TRANSFER_TOO_LARGE`, `FILE_COUNT_EXCEEDED`, `STORAGE_FULL` |
| 503  | `UPLOAD_LIMIT_REACHED`, `TRANSFER_LIMIT_REACHED`                              |

If a `413` lacks the expected API response, check each proxy's request limit. A proxy can
reject the body before it reaches the API. [Test upload rejections](#upload-rejections) in staging.

### Origin compression

Enable [gzip](https://nginx.org/en/docs/http/ngx_http_gzip_module.html) for HTML entry points and hashed JavaScript and CSS. Nginx includes
`text/html` by default. List the JavaScript and CSS types explicitly. Use level 6, a 1 KiB
minimum, `gzip_proxied any` for requests with `Via` and `gzip_vary on` for `Vary: Accept-Encoding`.

Keep `gzip_static off` for HTML so nonce substitution runs before compression. API, media
and metadata locations keep their existing behavior. [Check the origin](#public-site) on
cache misses. Cloudflare chooses the browser-facing encoding separately.

### Static asset caching

Production builds use `outputHashing: "all"`. Keep the following policies consistent with
[Cloudflare](#cache-rules-and-html). Changing cache headers alone requires no Angular rebuild.

| Resource                                                  | Browser policy | What to check                                                         |
|-----------------------------------------------------------|----------------|-----------------------------------------------------------------------|
| Hashed JavaScript, CSS and media                          | `expires 1y`   | `max-age=31536000` and an `Expires` date one year ahead               |
| Fixed-name images                                         | `expires -1`   | `no-cache` with revalidation, HTTP 304 allowed                        |
| [Public metadata](#public-metadata-and-android-app-links) | `expires -1`   | `no-cache` with revalidation, HTTP 404 if absent                      |
| HTML                                                      | `expires -1`   | `no-cache` with a fresh body and nonce, even for conditional requests |

Match eight-character mixed-case hashes on root-level bundles and fonts or images under
`/media/`. Never reuse a hashed URL for new content. Missing assets must return HTTP 404
without a long cache lifetime or the app shell. Keep `favicon.ico`, `icon.png`, `icon.svg`,
`snap-scrape.svg` and `social-preview.jpg` on the fixed-name policy.

After a change, check [asset caching and nonces](#asset-caching-and-nonces) and
[Lighthouse](#lighthouse-and-search-console).

### CSP compatibility

Use the same [document policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy) for every entry point. A visitor can open Secure Share
from the homepage or privacy policy without another HTML request. Exclude all app HTML from
script injection, analytics and session recording at the edge.

- **Build.** Keep bundles external and only generated startup scripts inline. The postbuild
  validator checks nonce placeholders on the root and executable inline scripts, including
  templates. It rejects fixed or mismatched nonces, inline handlers, JavaScript URLs and
  unsupported script types without rewriting HTML or changing execution timing.
- **Origin.** Keep `--with-http_sub_module`. The [substitution filter](https://nginx.org/en/docs/http/ngx_http_sub_module.html) handles
  `text/html` by default. Replace every placeholder with the same `$request_id` used in
  the CSP header. Disable ETags and modification-date validation for HTML so conditional
  requests receive HTTP 200 with a fresh nonce.
- **Nonce source.** The reference [Nginx 1.20.1 build](https://github.com/nginx/nginx/blob/release-1.20.1/src/http/ngx_http_variables.c#L2054) uses 16 OpenSSL-generated
  random bytes encoded as hexadecimal for `$request_id`. Recheck the generator after build
  changes. Never use a fixed nonce or copy a script hash from a console error.
- **Workers.** Keep scripts and connections same-origin. Only the [worker response](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy#csp_in_workers)
  adds [`wasm-unsafe-eval`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src#unsafe_webassembly_execution) for WebAssembly.
- **Styles and media.** `style-src 'unsafe-inline'` supports prerendered and runtime
  Angular/Optimus styles. The image rules allow previews and generated images. `media-src data:`
  supports the keep-awake fallback. See [Angular's CSP guidance](https://angular.dev/best-practices/security#content-security-policy).

[Apply and validate Nginx](#deploy-nginx) before deploying the first build with
nonce placeholders. Older builds with external startup scripts can use the same configuration.
Check the final HTML at the origin and edge. HSTS applies to public HTTPS responses.

## Verify and roll back

For a release, check [settings](#verify-public-settings), [transfers](#api-and-transfer-access)
and the [public site](#public-site) before ending maintenance. Use separate sender and
recipient sessions with disposable data. Keep transfer links, identifiers, keys and tokens
out of diagnostics.

- **Mail or DNS changes.** [Test both mail paths](#verify-support-email).
- **Web or cache changes.** Check [assets and nonces](#asset-caching-and-nonces),
  [metadata and Android links](#public-metadata-and-android-app-links),
  [source maps](#source-maps-and-browser-checks) and [Lighthouse](#lighthouse-and-search-console).
- **Failed checks.** [Roll back](#roll-back) the affected files or builds.

### Verify the web files

**Local · `snap-copy-web`** — Check the files in the live web root. Confirm Nginx can
traverse the directories and read the files under SELinux.

```cmd
ssh root@ssh.snapcopy.cc "cd /var/www/snapcopy/ && test -f index.html && test -f index.csr.html && test -f privacy-policy/index.html"
ssh root@ssh.snapcopy.cc "cd /var/www/snapcopy/ && test -f llms.txt && test -f robots.txt && test -f sitemap.xml"
ssh root@ssh.snapcopy.cc "cd /var/www/snapcopy/ && test -f favicon.ico && test -f icon.svg && test -f icon.png"
ssh root@ssh.snapcopy.cc "cd /var/www/snapcopy/ && test -f snap-scrape.svg && test -f social-preview.jpg && test -f worker-*.js"
ssh root@ssh.snapcopy.cc "cd /var/www/snapcopy/ && test -f .well-known/security.txt && test -f .well-known/assetlinks.json && test -f .well-known/ard.json"
```

### Validate Nginx

**Local · `snap-copy-ops`** — Use `nginx -V` over SSH to check the HTTP substitution and
gzip static modules. Run the second command only after a manual edit. [Deploy Nginx](#deploy-nginx)
already validates the site and restarts the service.

```cmd
ssh root@ssh.snapcopy.cc "nginx -V"
ssh root@ssh.snapcopy.cc "cd /etc/nginx/conf.d && nginx -t && service nginx restart && service nginx status --no-pager --lines=0"
```

### Verify public settings

**Local · `snap-copy-ops`** — Check the API on the Droplet after startup.

```cmd
ssh root@ssh.snapcopy.cc "curl --fail --silent --show-error --max-time 10 --include http://127.0.0.1:3000/environment"
```

**Local · `snap-copy-ops`** — Repeat through Nginx and Cloudflare.

```bash
curl --fail --silent --show-error --max-time 10 --include https://snapcopy.cc/api/v2/environment
```

**Expected.** Both responses return HTTP 200, `application/json` and `Cache-Control: no-store`.
Compare the [four fields](#public-transfer-settings) to the effective settings, including
systemd overrides. The public response must include `X-Content-Type-Options: nosniff` once.

If only the public URL returns HTML or `404`, check the proxy route. For a cached response,
check the Cloudflare bypass for `/api/v2/*`. Keep the full server environment private.

### API and transfer access

**Local · `snap-copy-ops`** — Check startup and test both routes. On the Droplet, `xargs`
substitutes the same fresh UUID into both URLs. Keep the logs private.

```cmd
ssh root@ssh.snapcopy.cc "service snapcopy-api status --no-pager --lines=0"
ssh root@ssh.snapcopy.cc "systemctl show snapcopy-api -p ActiveState -p SubState -p NRestarts"
ssh root@ssh.snapcopy.cc "journalctl -u snapcopy-api -n 50 --no-pager"
ssh root@ssh.snapcopy.cc "xargs -I UUID curl --silent --show-error --head --max-time 10 http://127.0.0.1:3000/transfer/UUID http://127.0.0.1:3000/secure/transfer/UUID < /proc/sys/kernel/random/uuid"
```

**Startup.** Expect `active` and `running`. Check the current startup entry for
`SQLite <engine>, schema 4, WAL enabled`. On a failed restart check `DATABASE_PATH`,
the identity file, permissions and embedded engine. Never clear storage to fix a restart.
The unit uses `Restart=always` and `RestartSec=5`. Check again after five seconds. If `NRestarts` keeps rising, look for the first Node.js
error in the journal. Check `/opt/snapcopy/api/dist/main.js` and the dependencies in
`/opt/snapcopy/api/node_modules` before replacing a working backup.

**Expected.** Both requests return `404`. Investigate connection
errors or `502` responses. For an active test transfer in the correct mode, expect `204`,
`Date`, `Transfer-Expires-At` and `Cache-Control: no-store`.

**Browser · Standard Share and Secure Share** — Repeat the following in each mode.

1. **Upload.** Send a small image. Check `POST /api/v2/upload/:uuid` or
   `POST /api/v2/secure/upload/:uuid` in the Network panel. Expect HTTP 200 and one object
   with `uuid`, `filename`, `size`, `expiresAt`, `thumbnailUrl` and `thumbnailLargeUrl`.
   **Completed** and the local expiry should appear immediately. The sender should make
   no download requests, including on retry.
2. **Pause and resume.** Start a second upload. Throttle the connection if needed. Check
   that **Share** shows a spinner and stays disabled. Select **Cancel**. The first file
   can be shared while paused once any Secure manifest is saved. **Continue** restarts
   only the interrupted file before proceeding through the queue.
3. **Receive.** Open the QR link on another device. Match the first upload to the
   recipient's `files` entry by `uuid`. Check that previews and downloads use the same
   file UUID and the filenames display correctly. In Secure Share, unlock with the separately
   shared key, select **Relock** and unlock again.
4. **Download.** Save one file, then use **Download** for the remaining checked files.
   Compare the bytes with the originals. Repeating a completed selection should ask for
   confirmation. Check memory use and timing on mobile.
5. **Check deadlines.** Repeat `HEAD /api/v2/transfer/:uuid` and
   `HEAD /api/v2/secure/transfer/:uuid` through Cloudflare in their respective modes.
   Check the same status and headers as on loopback. Status checks, reads and rejected
   uploads must leave the deadline unchanged. A later successful upload can extend access
   without changing the first file's expiry.
6. **Delete.** Cancel a removal and confirm no `DELETE` was sent. Start a third upload,
   pause it and confirm **Delete All**. Expect one `DELETE /upload/:uuid/:fileUuid` under
   the mode's API base per completed file, starting at the bottom. Pending and failed
   uploads clear locally. A `404` counts as removed. Other errors leave the row available
   for retry. The transfer stays open for new uploads.
7. **Expire.** Let a separate file expire. Its original and preview must become unavailable
   before cleanup removes them. An expired transfer returns `404` on the status check.

#### Upload rejections

**Staging only.** Use small disposable files and a file limit low enough to exercise the API within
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

### Public site

**Local · `snap-copy-web`** — Use Bash in the checkout containing the deployed browser
build. Follow the HTTP and `www` redirects first.

```bash
for url in http://snapcopy.cc/privacy-policy https://www.snapcopy.cc/privacy-policy; do
  curl --silent --show-error --location --max-redirs 3 --max-time 30 --output /dev/null \
    --write-out '%{http_code} %{url_effective}\n' "$url"
done
```

**Expected.** Both requests finish at `https://snapcopy.cc/privacy-policy` with HTTP 200
and no redirect loop.

**Local · `snap-copy-web`** — Check the canonical host without following redirects.
The sample download paths exercise the client shell without using real transfers.

```bash
for path in / /index.html /index.csr.html /privacy-policy /privacy-policy/ /privacy-policy/index.html \
  /secure /download/deployment-check /secure/download/deployment-check \
  /social-preview.jpg /api/v2/deployment-check; do
  curl --silent --show-error --max-time 30 --dump-header - --output /dev/null "https://snapcopy.cc$path"
done
```

**Expected.** All responses include the six [security headers](#routing-and-response-headers),
including the API error.

| Paths                                          | Expected response                                                    |
|------------------------------------------------|----------------------------------------------------------------------|
| Homepage, privacy policy and HTML entry points | HTTP 200, HTML, `Cache-Control: no-cache`                            |
| `/secure` and both download routes             | Same HTML policy, `noindex, nofollow`, no canonical link or `og:url` |
| `/social-preview.jpg`                          | HTTP 200, `image/jpeg`, `Cache-Control: no-cache`                    |
| `/api/v2/deployment-check`                     | HTTP 404                                                             |

**Social preview.** Open Graph, Twitter and WebApplication JSON-LD should reference the same
1200 × 630 JPEG at `https://snapcopy.cc/social-preview.jpg`. Compare the SVG browser icon,
ICO fallback, PNG Apple touch icon and Snap Scrape footer image against the deployed build.

**Origin compression.** Compare direct origin responses for `Accept-Encoding: gzip` and
`Accept-Encoding: identity`. For HTML and hashed JavaScript or CSS over 1 KiB, expect gzip
only for the first request and `Vary: Accept-Encoding` on both. Decompress before comparing.
Asset bytes must match. HTML may differ only by nonce, which must match its CSP header.
Check cache and security headers too. A Cloudflare cache hit cannot verify origin compression.
The public response may use gzip, Brotli or Zstandard.

#### Asset caching and nonces

**Local · `snap-copy-web`** — Check the built assets, fixed filenames and two missing files.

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

**Expected.** Verify the six security headers on every response.

- **Hashed files.** Expect HTTP 200, the correct MIME type and `Cache-Control: max-age=31536000`.
  Check a mixed-case chunk and the main bundle. With browser caching enabled in DevTools,
  reload the homepage and confirm the assets come from memory or disk.
- **Fixed images.** Expect HTTP 200 and `Cache-Control: no-cache`. Send an image's ETag in
  `If-None-Match`. HTTP 304 is valid for unchanged content and must retain the policy.
- **Missing assets.** Expect HTTP 404 without a long cache lifetime or Angular shell.

Compare origin and edge responses before and after purging affected URLs. A fresh query
string can help diagnose stale copies. Verify the canonical URL before completing the rollout.

**HTML.** Fetch each path twice, both uncompressed and with `curl --compressed`.

1. Expect a new `script-src` nonce on each response, no ETag and `DYNAMIC` or `BYPASS` at
   Cloudflare. No `__SNAP_COPY_CSP_NONCE__` placeholder should remain.
2. Match the root's `ngCspNonce` and every executable inline script's nonce to the CSP header.
3. Send the previous `Last-Modified` value in `If-Modified-Since`. Expect HTTP 200 with a
   fresh body and nonce.

**Browser.** Start a fresh session from each of the homepage, privacy policy, `/secure`
and both download routes. Switch modes and select the Snap Copy logo. The document should
stay loaded without third-party scripts or CSP violations. Confirm a secure upload succeeds.
The privacy page's raw HTML must include the title, policy sections and canonical URL.
Opening and closing its dialog should preserve the page and URL.

#### Public metadata and Android App Links

**Local · `snap-copy-web`** — Check these paths without following redirects.

```bash
for path in /.well-known/security.txt /robots.txt /sitemap.xml /llms.txt /.well-known/ard.json /.well-known/assetlinks.json; do
  curl --fail --silent --show-error --max-time 30 --include "https://snapcopy.cc$path"
done
```

**Expected.** Each response matches its `public/` file and returns HTTP 200, `Cache-Control: no-cache`
and all six security headers. Authentication prompts, challenges and redirects break discovery.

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

**Local · `snap-copy-web`** — Connect an Android 12+ device with a build signed by the
listed certificate. Request verification with Android Debug Bridge.

```bash
adb shell pm verify-app-links --re-verify cc.snapcopy.app

adb shell pm get-app-links cc.snapcopy.app
```

**Expected.** Allow time for the device to fetch the association. Repeat `get-app-links`
and confirm `snapcopy.cc` reports `verified`. With **Open supported links** enabled, scan a new download QR
code with the app closed, then scan another with the app open. Both should open the corresponding
transfer in Snap Copy. On a device without the app, confirm that the QR link opens the browser
download page. See [Android's App Links verification guide](https://developer.android.com/training/app-links/verify-applinks).

#### Source maps and browser checks

**Local · `snap-copy-web`** — Check the generated maps and a missing map.

```bash
for map_path in dist/snap-copy-web/browser/*.js.map; do
  curl --fail --silent --show-error --max-time 30 --dump-header - --output /dev/null \
    "https://snapcopy.cc/${map_path##*/}"
done

curl --silent --show-error --max-time 30 --dump-header - --output /dev/null \
  https://snapcopy.cc/nonexistent-source-map.js.map
```

**Expected.** Each generated map returns HTTP 200, `Content-Type: application/json`, and the same six
security headers. The nonexistent map should return HTTP 404 without the Angular client shell.
In Chrome DevTools, confirm that the main bundle and lazy-loaded chunks load their maps and show
the original source text. Check the [Developer Resources panel](https://developer.chrome.com/docs/devtools/developer-resources)
for missing maps and inspect the generated maps for `sourcesContent`.

**Browser.** Check that the homepage renders before JavaScript and a direct download starts with
the client shell. Use test data to check hydration, dialogs, QR sharing, previews, uploads,
downloads, and support. Look for CSP or hydration errors in the console. With application JavaScript
delayed, click a prerendered control and confirm it takes effect once after hydration. Confirm the
full stylesheet activates, dialogs still work, and the page keeps its initial appearance.

### Verify support email

**Browser · Support and Proton Mail** — These checks send real mail. Use an authorized
address you control and a short test message. Omit transfer links, keys and personal data.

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
[previous API environment](#deploy-the-environment) with a valid token. Allow for DNS
propagation and repeat both mail checks. An API restart briefly interrupts both sharing
modes, so [verify transfers](#api-and-transfer-access) after a restart.

### Lighthouse and Search Console

**Browser · Chrome DevTools** — Run [Lighthouse](https://developer.chrome.com/docs/devtools/lighthouse)
against `https://snapcopy.cc/` and `https://snapcopy.cc/privacy-policy`.
Use a clean browser profile, **Navigation** mode and **Clear storage**. Check
Performance, Accessibility, Best Practices and SEO. Run mobile and desktop separately.
Compare the same URL, device and throttling settings across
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

**Local · `snap-copy-ops`** — Stay in maintenance. Restore only failed components with
verified backups. For a first installation, correct the problem and complete the original
procedure. Use the configuration restart commands only when the same build and verified
store remain in place.

**API.** A rollback is a new deployment and invalidates all transfers. Restore only a
verified UUID-capable build with its installer and dependencies from `api.bak`. Review the
[rollback criteria](handoffs/sqlite-wal.md). If the backup lacks the installer, keep
traffic closed and deploy a corrected build. The following commands leave the API stopped.

**Windows CMD**

```cmd
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy && test -s api.bak/dist/main.js && test -s api.bak/dist/openapi.yaml && test -s api.bak/dist/database/install.js && test -s api.bak/dist/database/sqlite.worker.js && test -d api.bak/node_modules && service snapcopy-api stop" && ^
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy && rm -rf -- api/dist api/node_modules && cp -a api.bak/dist api.bak/package.json api.bak/package-lock.json api.bak/node_modules api/"
```

<details>
<summary>PowerShell 7+ and Bash</summary>

```bash
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy && test -s api.bak/dist/main.js && test -s api.bak/dist/openapi.yaml && test -s api.bak/dist/database/install.js && test -s api.bak/dist/database/sqlite.worker.js && test -d api.bak/node_modules && service snapcopy-api stop" &&
ssh root@ssh.snapcopy.cc "cd /opt/snapcopy && rm -rf -- api/dist api/node_modules && cp -a api.bak/dist api.bak/package.json api.bak/package-lock.json api.bak/node_modules api/"
```

</details>

With the matching unit and environment in place, repeat **steps 2 and 3** of
[Deploy the API](#deploy-the-api) with the restored build. Initialize its empty schema
and verify startup. Restore the matching clients before reopening traffic.

**Web app.** Restore the browser files from `/var/www/snapcopy.bak` to `/var/www/snapcopy/`.
Both modes may be unavailable while the files are restored.

```cmd
ssh root@ssh.snapcopy.cc "cd /var/www && test -s snapcopy.bak/index.html && test ! -L snapcopy && find snapcopy -xdev -mindepth 1 -delete && cp -a snapcopy.bak/. snapcopy/"
```

**API service.** Restore the previous systemd unit and reload it. Restarting the API
briefly interrupts both sharing modes.

```cmd
ssh root@ssh.snapcopy.cc "cd /etc/systemd/system && cp -p snapcopy-api.service.bak snapcopy-api.service && systemd-analyze verify ./snapcopy-api.service && systemctl daemon-reload && service snapcopy-api restart && service snapcopy-api status --no-pager --lines=0"
```

**API environment.** Restore `/etc/snapcopy/api.env` from `/etc/snapcopy/api.env.bak`.
Check that the backup points to the same three private paths and supports the current build.
If paths differ, stop and correct the environment. Never reconnect an old store.

```cmd
ssh root@ssh.snapcopy.cc "cd /etc/snapcopy && cp -p api.env.bak api.env && service snapcopy-api restart && service snapcopy-api status --no-pager --lines=0"
```

**Nginx.** Restore `snapcopy.conf.bak`, validate and restart Nginx.

```cmd
ssh root@ssh.snapcopy.cc "cd /etc/nginx/conf.d && cp -p snapcopy.conf.bak snapcopy.conf && nginx -t && service nginx restart && service nginx status --no-pager --lines=0"
```

**Verify.** Restore any changed service settings and Cloudflare rules. Purge affected URLs
and repeat the [release checks](#verify-and-roll-back) in both modes with the restored
API prefix. Browser cache lifetimes still apply.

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

**Roll back.** If a firewall change breaks access, restore the previous rules from the open session
or DigitalOcean control panel. Recheck the [public site](#public-site) and
[both sharing modes](#api-and-transfer-access).

### Optional video previews

**Local · `snap-copy-ops`** — Complete this one-time setup on the Droplet before stopping the API. Enable
[Rocky's CRB and EPEL repositories](https://docs.rockylinux.org/teams/rel_eng/repo/), add
RPM Fusion Free, then install its
[FFmpeg package](https://download1.rpmfusion.org/free/el/updates/9/x86_64/repoview/ffmpeg.html).

```cmd
ssh root@ssh.snapcopy.cc "dnf install -y dnf-plugins-core && dnf config-manager --set-enabled crb"
ssh root@ssh.snapcopy.cc "dnf install -y epel-release"
ssh root@ssh.snapcopy.cc "dnf install -y https://mirrors.rpmfusion.org/free/el/rpmfusion-free-release-9.noarch.rpm"
ssh root@ssh.snapcopy.cc "dnf install -y ffmpeg && command -v ffmpeg && /usr/bin/ffmpeg -version"
```

**Expected.** The executable path from `command -v ffmpeg` matches `FFMPEG_PATH` in the
[API environment](api.env). Check it before uploading the file.

Verify that the service account can execute FFmpeg. If the binary is missing, the API logs a
warning once per process and accepts video uploads with both thumbnail URLs set to `null`.
Images and GIFs continue to use Sharp. Video support depends on the installed FFmpeg build.

## Cloudflare

### DNS and HTTPS

- Proxy `snapcopy.cc` and `www.snapcopy.cc` through Cloudflare. Keep the direct SSH and SCP host
  `ssh.snapcopy.cc` **DNS only**. It exposes the origin address, so restrict access at the
  [Droplet firewall](#digitalocean-droplet). See Cloudflare's [proxy status](https://developers.cloudflare.com/dns/proxy-status/)
  and [supported ports](https://developers.cloudflare.com/fundamentals/reference/network-ports/).
- Redirect [HTTP to HTTPS](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/)
  and [`www` to the apex domain](https://developers.cloudflare.com/rules/url-forwarding/examples/redirect-www-to-root/)
  at the edge. Preserve the path and query so links still open the right page. The
  [Nginx site](snapcopy.conf) listens on port 443 for `snapcopy.cc`.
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

**Roll back.** Save the previous rules before editing. A rule change needs no API restart, but a bad
redirect or cached HTML can affect both modes immediately. If the [public checks](#public-site)
fail, restore the changed rules, purge stale copies and retest [both modes](#api-and-transfer-access).

## Mailtrap and Proton Mail

The **Support** dialog sends one `POST /api/v2/mail` request in either sharing mode. Nginx
forwards it to `POST /mail`. The API calls [Mailtrap's transactional API](https://docs.mailtrap.io/email-live-sending/setup/api-integration)
over HTTPS. Direct email to <support@snapcopy.cc> skips the web app, API and Mailtrap.
Check both paths in Proton Mail, especially after DNS changes.

| [API setting](api.env)        | Purpose                                                            |
|-------------------------------|--------------------------------------------------------------------|
| `MAILTRAP_API_TOKEN`          | Use a production token with sending access to the verified domain. |
| `MAIL_FROM`                   | Verified sender. The template uses `support@snapcopy.cc`.          |
| `MAIL_TO`                     | Destination inbox. The template also uses `support@snapcopy.cc`.   |
| `MAIL_SUBJECT`                | Fixed subject line, `Snap Copy support request` by default.        |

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

## Local checks

**Local · `snap-copy-ops`** — Use Node.js 22 or newer. These checks inspect the guide and
linked configuration without contacting the site. [Validate Nginx](#validate-nginx) on the
Droplet to check the installed modules and certificate paths.

```bash
node --test scripts/config.spec.mjs scripts/check-apk.spec.mjs
git diff --check
```

See the [changelog](CHANGES.md) and [contributor instructions](AGENTS.md) for maintenance details.

## Privacy Policy

The [Privacy Policy](PRIVACY.md) covers repository activity, diagnostics and contact information.

## License

[MIT License](LICENSE) · Copyright © 2026–2027 Ricardo Saracino
