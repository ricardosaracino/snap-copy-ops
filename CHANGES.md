# Changelog

## Unreleased

### Added

- Verify the APK signature and match its certificate to App Links. Check the version, application ID and checksum against the source checkouts. Check the SQLite worker before reset and rollback.

- Document [sender recovery](handoffs/sender-recovery.md), per-file receipts and burn after a confirmed save.
- Add the private `DATABASE_PATH` and document the [SQLite WAL installer](handoffs/sqlite-wal.md), service permissions, monitoring and [file UUID checks](handoffs/sqlite-wal.md#file-uuid-checks).
- Add the production `snapcopy-api.service` systemd unit and document how to install, verify and roll it back.

### Breaking Changes

- Clear Standard and Secure uploads and recreate SQLite on every API deployment and rollback. Existing shares end immediately. Routine restarts retain unexpired files.

### Improved

- Check the storage paths, deployment order and rollback procedure in the local configuration tests.
- Use `service` to control and check the API and Nginx during deployment and rollback. Keep `systemctl` for unit properties, daemon reloads and boot configuration.
- Group the API, web app, environment and Nginx procedures under Deployment. Preserve earlier links to “Deploy the Environment”. Deploy directly to the live paths with SSH and SCP, refresh each `.bak` backup before uploading and document verification and recovery.
- Keep a single `api.env` template and the Nginx site `snapcopy.conf` at the project root. Upload both from the root and keep the Mailtrap placeholder in Git.
- Document Cloudflare DNS, TLS, caching and script settings alongside DigitalOcean firewall and storage checks.
- Trace support messages through Mailtrap and Proton Mail, including DNS verification, delivery checks and recovery.
- Add repeatable Lighthouse and Search Console checks for the public site.
- Distinguish the four public transfer settings from private API capacity and credentials. Document how to verify the settings and upload errors through the existing `/api/v2` proxy.

### Fixed

- Restore read and directory traversal permissions on the uploaded API build so the `snapcopy` service can load `dist/main.js` after deployment.
- Serve the browser build directly from `/var/www/snapcopy/`. Align the Nginx root, API `WEB_ROOT`, deployment and verification commands. Back up and restore the site using `/var/www/snapcopy.bak`.
- Correct the API environment setup, upload and rollback paths to `/etc/snapcopy/api.env` and `/etc/snapcopy/api.env.bak`. Check the systemd environment file and working directory before uploading.
- Double-quote remote SSH commands and split deployment and rollback chains across lines. Include copyable examples that stop on failure in Windows CMD, PowerShell 7+ and Bash.
- Send `X-Content-Type-Options: nosniff` once on proxied API responses. Preserve the API's cache policy and close upstream connections when Nginx detects a cancelled request.

### Technical Changes

- Forward WebSocket upgrades only on the event path, allow the production WSS origin and omit deep links from Nginx access logs. Verify schema 4, the bundled OpenAPI file, claims and grant rotation before cutover.
- Clarify Git permissions and track each handoff in the [status index](handoffs/README.md).
- Align README navigation and privacy formatting. Add [agent instructions](AGENTS.md#start-here) for configuration, storage and deployment checks.
- Store Standard and Secure Share uploads in separate directories under `/var/lib/snapcopy/v2/`. Create both directories and deploy the updated API environment. Existing transfers outside the v2 directories will no longer be served.
- Check the public settings table against the API template and verify that the Nginx upload limit fits the largest web file, encrypted preview and multipart framing.

## [2.0.0] - Draft

### Added

- Consolidate production settings and deployment steps for Snap Copy Web and the Snap Copy API.
- Document how to stage and roll back builds, check both sharing modes and verify the public site.
- Add the project guidelines, privacy policy and MIT license.

### Breaking Changes

- Clear Standard and Secure uploads and recreate SQLite on every API deployment and rollback. Existing shares end immediately. Routine restarts retain unexpired files.

### Improved

- Link the standalone Nginx site and API environment template from the deployment guide. Document how to stage both with `scp`, keep the Mailtrap token on the server and roll back configuration changes.

### Breaking Changes

- Switch the public API from `/api` to `/api/v2` for Standard Share, Secure Share and support requests. Rebuild the web app, check the Cloudflare cache bypass and switch Nginx with both builds. Restore the matching configuration and builds on rollback.

### Technical Changes

- Record version 2.0.0 in `VERSION` and check the deployment guide against it.
- Keep one Nginx configuration for the static site and both API routes, including CSP nonces, upload limits, transfer headers and cache rules.
- Check the configuration files, README links and `scp` destinations with local Node.js tests.
